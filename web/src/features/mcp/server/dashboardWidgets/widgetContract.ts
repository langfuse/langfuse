import { z } from "zod";
import { ForbiddenError } from "@langfuse/shared";
import { widgetDefinitionSaveSchema } from "@langfuse/shared/dashboards";
import {
  buildDashboardWidgetUrl,
  DashboardService,
  type WidgetReadDomain,
} from "@langfuse/shared/src/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { toSavedWidgetEditorDefinition } from "@/src/features/widgets/utils/widget-definition";
import type { ServerContext } from "@/src/features/mcp/types";
import { getDashboardAuthoringUser } from "./authoringAccess";

// MCP clients consume a plain object schema; the full kind-specific schema
// validates calls and is available through getDashboardWidgetGuide.
export const widgetDefinitionInput = z.object({
  schemaVersion: z
    .literal(1)
    .describe("Version of the complete widget contract."),
  kind: z.enum(["multiQuery", "markdown"]),
  config: z
    .looseObject({})
    .describe(
      "Read getDashboardWidgetGuide for the full schema and examples. Charts contain title, queries, display and optional named formulas. Markdown contains title (empty) and content. No tabs or classic query fields.",
    ),
});

export const widgetCreateInput = z.strictObject({
  definition: widgetDefinitionSaveSchema,
});
export const widgetSaveInput = widgetCreateInput
  .extend({
    widgetId: z.string().optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.widgetId && input.expectedRevision === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["expectedRevision"],
        message: "Fetch the current widget revision before editing.",
      });
  });

/** MCP exposes one definition contract, including for classic saved rows. */
export function toMcpWidget(widget: WidgetReadDomain) {
  const record = {
    id: widget.id,
    name: widget.name,
    description: widget.description,
    revision: widget.revision ?? 0,
    createdAt: widget.createdAt,
    updatedAt: widget.updatedAt,
    readOnly: widget.owner === "LANGFUSE",
  };
  if (widget.invalid)
    return {
      ...record,
      definition: null,
      invalid: true,
      error: "This saved widget has an invalid or unsupported definition.",
    };
  try {
    return {
      ...record,
      definition: widget.definition ?? toSavedWidgetEditorDefinition(widget),
      invalid: false,
      ...(widget.definition == null
        ? {
            warnings: [
              "Adapted from a classic widget without changing storage. Saving upgrades it to the new format; classic REST PATCH will then return 409. Verify row limits, sorting and query results before saving: the new planner defaults to 100 rows when no rowLimit is specified.",
            ],
          }
        : {}),
    };
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return {
      ...record,
      definition: null,
      invalid: true,
      error:
        "This classic widget cannot be represented by the supported widget schema.",
    };
  }
}

export async function saveMcpWidget(
  input: z.infer<typeof widgetSaveInput>,
  context: ServerContext,
  toolName:
    | "createDashboardWidget"
    | "updateDashboardWidget"
    | "saveDashboardWidget",
) {
  let userId: string | undefined;
  if (context.inAppAgent) {
    const user = await getDashboardAuthoringUser(context);
    if (!user)
      throw new ForbiddenError(
        "New dashboard widget authoring is not enabled for this user.",
      );
    if (
      context.inAppAgent.permissions !== "tool-allowlist" ||
      !context.inAppAgent.allowedToolNames.includes(toolName)
    )
      throw new ForbiddenError("Widget changes require user approval.");
    userId = user.id;
  }
  const result = await DashboardService.saveWidgetDefinition(
    context.projectId,
    input,
    userId,
  );
  await auditLog({
    action: input.widgetId ? "update" : "create",
    resourceType: "dashboardWidget",
    resourceId: result.widget.id,
    projectId: context.projectId,
    orgId: context.orgId,
    apiKeyId: context.apiKeyId,
    after: result.widget,
  });
  return {
    ...result,
    widget: toMcpWidget(result.widget),
    url: buildDashboardWidgetUrl({
      projectId: context.projectId,
      widgetId: result.widget.id,
    }),
  };
}
