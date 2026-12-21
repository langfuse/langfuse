import { z } from "zod";
import { env } from "@/src/env.mjs";
import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { flattenMultiQueryTab } from "@langfuse/shared/dashboards";
import {
  buildDashboardUrl,
  convertWidgetToCharts,
  DashboardService,
} from "@langfuse/shared/src/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { buildHomeWidgetRecipe } from "@/src/features/dashboard-blocks/homeWidgetRecipes";
import { toApiDashboard } from "@/src/features/dashboard/server/public-dashboard-service";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import { DashboardPlacementSchema } from "@/src/features/public-api/types/unstable-dashboards";
import { getDashboardUser, isInAppAgentToolAllowed } from "../authoringAccess";
import { toMcpWidget } from "../widgetContract";

const conversionInput = z.strictObject({
  dashboardId: z.string(),
  queryVersion: z
    .enum(["v1", "v2"])
    .optional()
    .describe(
      "The legacy card's analytics read path, not the widget schemaVersion. Required for external MCP; confirm whether the card uses v1 or v2 before converting. Halo derives this from its author's current read path.",
    ),
  expectedPlacement: DashboardPlacementSchema.options[1].describe(
    "The complete preset placement returned by getDashboard, including its current position and size. Conversion fails if it has changed.",
  ),
  models: z
    .array(z.string())
    .optional()
    .describe(
      "Required for model usage and model latency cards. Supply the models selected on the legacy card; do not broaden its population by guessing.",
    ),
  scores: z
    .array(
      z.object({
        name: z.string(),
        source: z.string(),
        dataType: z.enum(["NUMERIC", "BOOLEAN", "CATEGORICAL"]),
      }),
    )
    .max(4)
    .optional()
    .describe(
      "Required for score analytics cards. Supply the selected score names, sources, and data types.",
    ),
});

export const [convertDashboardPlacementTool, handleConvertDashboardPlacement] =
  defineTool({
    name: "convertDashboardPlacement",
    action: "dashboards:CUD",
    description:
      "Convert an existing legacy Home preset card into independently editable saved chart widgets, one per original tab. Read getDashboard first and pass its complete preset placement as expectedPlacement. External MCP must also supply queryVersion, the legacy card's analytics read path (v1 or v2, not widget schemaVersion). Model and score cards require their explicit selections; these are not stored in the placement. Ask the user when unknown. The first chart keeps its position; others fill new rows below it and move later widgets down. Managed dashboards must be copied first. Returns the new widget definitions, dashboard layout, and conversion limitations. Halo writes require approval.",
    baseSchema: conversionInput,
    inputSchema: conversionInput,
    annotations: { destructiveHint: true },
    handler: (input, context) =>
      runMcpTool({
        spanName: "mcp.dashboards.convert_placement",
        context,
        fn: async () => {
          const author = await getDashboardUser(
            context,
            "dashboards:CUD",
            "convertDashboardPlacement",
          );
          if (context.inAppAgent) {
            if (!author)
              throw new ForbiddenError(
                "You do not have permission to edit dashboard widgets.",
              );
            if (
              !isInAppAgentToolAllowed(
                context.inAppAgent,
                "convertDashboardPlacement",
              )
            )
              throw new ForbiddenError("Widget changes require user approval.");
          }
          const authorVersion = author?.v4BetaEnabled ? "v2" : "v1";
          if (
            context.inAppAgent &&
            input.queryVersion &&
            input.queryVersion !== authorVersion
          )
            throw new InvalidRequestError(
              "queryVersion must match the Halo author's analytics read path.",
            );
          const queryVersion = context.inAppAgent
            ? authorVersion
            : input.queryVersion;
          if (!queryVersion)
            throw new InvalidRequestError(
              "Supply queryVersion (v1 or v2) for the legacy card's analytics read path before converting. This is not the widget schemaVersion. Ask the user when unknown; choosing the wrong read path can change the card's charts and population.",
            );
          if (
            queryVersion === "v2" &&
            (env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN !== "true" ||
              env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy")
          )
            throw new InvalidRequestError(
              "The v2 analytics read path is unavailable on this deployment. Convert only cards using queryVersion v1.",
            );
          const dashboard = await DashboardService.getDashboard(
            input.dashboardId,
            context.projectId,
          );
          if (!dashboard)
            throw new LangfuseNotFoundError("Dashboard not found");
          if (dashboard.owner === "LANGFUSE")
            throw new InvalidRequestError(
              "Managed dashboards are read-only. Copy their widgets into a project dashboard before editing.",
            );
          const recipe = buildHomeWidgetRecipe(
            input.expectedPlacement.presetId,
            {
              version: queryVersion,
              models: input.models,
              scores: input.scores,
            },
          );
          if ("reason" in recipe) throw new InvalidRequestError(recipe.reason);
          const { width, height, ...placement } = input.expectedPlacement;
          const result = await convertWidgetToCharts(
            context.projectId,
            {
              dashboardId: dashboard.id,
              placement: { ...placement, x_size: width, y_size: height },
              definitions: recipe.config.tabs
                .filter((tab) => recipe.conversionTabIds.includes(tab.id))
                .map((tab) => ({
                  schemaVersion: 1,
                  kind: "multiQuery",
                  config: flattenMultiQueryTab(recipe.config, tab),
                })),
            },
            author?.id,
          );
          const updated = await DashboardService.getDashboard(
            dashboard.id,
            context.projectId,
          );
          await auditLog({
            action: "update",
            resourceType: "dashboard",
            resourceId: dashboard.id,
            projectId: context.projectId,
            orgId: context.orgId,
            apiKeyId: context.apiKeyId,
            before: dashboard,
            after: { dashboard: updated, widgets: result.widgets },
          });
          return {
            widgets: result.widgets.map(toMcpWidget),
            dashboard: updated ? toApiDashboard(updated) : null,
            limitations: recipe.limitations,
            url: buildDashboardUrl({
              projectId: context.projectId,
              dashboardId: dashboard.id,
            }),
          };
        },
      }),
  });
