import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import type { ApiAccessScope } from "@langfuse/shared/src/server";
import { ZodError } from "zod";
import { authorize } from "@/src/features/rbac/authorize";
import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import { canCallTool, getEnabledTool } from "@/src/features/mcp/server/tools";
import { isAppToolResult } from "@/src/features/mcp/core/mcp-app";
import { type WidgetTimeRange } from "@/src/features/mcp/core/widget-time-ranges";
import type { ServerContext } from "@/src/features/mcp/types";
import type { Policy } from "@/src/features/rbac/types";
import { withTimeRange } from "@/src/features/mcp/views/widget/timeRanges";
import { readWidgetPayload } from "@/src/features/in-app-agent/widgets/widgetPayload";

/**
 * Runs the `renderWidget` MCP tool's handler in-process for the drawer's
 * native widget card. The card already has the payload of the model's call;
 * this only serves the user's own re-renders (time range, refresh).
 *
 * The context is the signed-in user's, read-only, and the call passes the
 * same feature, permission and policy gates as an MCP `tools/call`.
 */
export async function renderInAppAgentWidget(params: {
  scope: ApiAccessScope;
  userId: string;
  /** The signed-in user's policy sets, from the session. */
  policies: Policy[][];
  toolArguments: Record<string, unknown>;
  timeRange: WidgetTimeRange;
}) {
  const { scope } = params;
  if (!scope.projectId) {
    throw new InvalidRequestError("A project is required to draw a widget");
  }

  const context: ServerContext = {
    projectId: scope.projectId,
    orgId: scope.orgId,
    userId: params.userId,
    apiKeyId: scope.apiKeyId,
    publicKey: scope.publicKey,
    plan: scope.plan,
    rateLimitOverrides: scope.rateLimitOverrides,
    accessAuditLogEnabled: scope.accessAuditLogEnabled,
    userAgent: "langfuse-in-app-agent-widget",
    inAppAgent: { permissions: "read" },
    // Handlers do not read `auth`; the policy check below uses the policies.
    auth: {
      principal: { kind: "user", userId: params.userId, organizations: [] },
      policies: params.policies,
    },
  };

  const tool = await getEnabledTool("renderWidget", context);
  if (!tool || !canCallTool(tool, context)) {
    throw new ForbiddenError("renderWidget is not available");
  }
  const { action } = tool.definition;
  if (
    action !== __dangerouslySkipAuthz &&
    !authorize(
      context.auth,
      OrganizationId(scope.orgId),
      action,
      ProjectId(scope.projectId),
    ).success
  ) {
    throw new ForbiddenError("Not allowed to read metrics in this project");
  }

  let result: unknown;
  try {
    result = await tool.handler(
      withTimeRange(params.toolArguments, params.timeRange),
      context,
    );
  } catch (error) {
    // Bad time ranges or stale stored arguments are the caller's input.
    if (error instanceof ZodError) {
      throw new InvalidRequestError(error.issues[0]?.message ?? error.message);
    }
    throw error;
  }

  const widget = isAppToolResult(result)
    ? readWidgetPayload({ _meta: result.meta })
    : undefined;
  if (!isAppToolResult(result) || !widget) {
    throw new InvalidRequestError("renderWidget returned no widget");
  }

  return { widget };
}
