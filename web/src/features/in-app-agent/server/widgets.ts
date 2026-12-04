import { InvalidRequestError } from "@langfuse/shared";
import type { ApiAccessScope } from "@langfuse/shared/src/server";
import { isAppToolResult } from "@/src/features/mcp/core/mcp-app";
import { type WidgetTimeRange } from "@/src/features/mcp/core/widget-time-ranges";
import { handleRenderWidget } from "@/src/features/mcp/server/apps/tools/renderWidget";
import type { ServerContext } from "@/src/features/mcp/types";
import type { Policy } from "@/src/features/rbac/types";
import { withTimeRange } from "@/src/features/mcp/views/widget/timeRanges";
import { readWidgetPayload } from "@/src/features/in-app-agent/widgets/widgetPayload";

/**
 * Runs the `renderWidget` MCP tool's handler in-process for the drawer's
 * native widget card. The card already has the payload of the model's call;
 * this only serves the user's own re-renders (time range, refresh).
 *
 * The context is the signed-in user's, read-only: `renderWidget` is a
 * `metrics:read` tool and the procedure is project-member gated.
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
    // renderWidget does not authorize through `auth`; the procedure gates it.
    auth: {
      principal: { kind: "user", userId: params.userId, organizations: [] },
      policies: params.policies,
    },
  };

  // The sandbox's `silent` flag is Halo's own argument, not the tool's.
  const { silent: _silent, ...toolArguments } = params.toolArguments;
  const result = await handleRenderWidget(
    withTimeRange(toolArguments, params.timeRange) as Parameters<
      typeof handleRenderWidget
    >[0],
    context,
  );

  const widget = isAppToolResult(result)
    ? readWidgetPayload({ _meta: result.meta })
    : undefined;
  if (!isAppToolResult(result) || !widget) {
    throw new InvalidRequestError("renderWidget returned no widget");
  }

  return { widget };
}
