import { z } from "zod";
import {
  DashboardWidgetChartType,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { metricAggregations } from "@langfuse/shared/query";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import {
  DashboardWidgetChartConfigBaseSchema,
  DashboardWidgetFilterBaseSchema,
} from "@/src/features/mcp/server/dashboardWidgets/tools/createDashboardWidget";
import {
  buildDashboardUrl,
  DashboardService,
  resolveCuratedDashboard,
  buildDashboardWidgetUrl,
} from "@langfuse/shared/src/server";
import {
  GetUnstableDashboardWidgetsQuery,
  DashboardWidgetIdQuery,
  PatchUnstableDashboardWidgetBody,
} from "@/src/features/public-api/types/unstable-dashboard-widgets";
import {
  DashboardIdQuery,
  GetUnstableDashboardsQuery,
  PatchUnstableDashboardBody,
  PostUnstableDashboardBody,
} from "@/src/features/public-api/types/unstable-dashboards";
import {
  deletePublicDashboardWidget,
  getPublicDashboardWidget,
  listPublicDashboardWidgets,
  updatePublicDashboardWidget,
  toApiDashboardWidgetRead,
} from "@/src/features/widgets/server/public-dashboard-widget-service";
import {
  addPublicDashboardPlacement,
  createPublicDashboard,
  deletePublicDashboard,
  deletePublicDashboardPlacement,
  getPublicDashboard,
  listPublicDashboards,
  toApiDashboard,
  updatePublicDashboard,
  updatePublicDashboardPlacement,
} from "@/src/features/dashboard/server/public-dashboard-service";

import { getDashboardAuthoringUser } from "../authoringAccess";

const auditScope = (context: { orgId: string; apiKeyId: string }) => ({
  orgId: context.orgId,
  apiKeyId: context.apiKeyId,
});
// On add, id and position are optional: the service generates an id and
// appends below existing tiles with the UI's default 6x6 size.
const placementCreateBaseSchema = z.object({
  type: z.enum(["widget", "preset"]),
  id: z.string().optional(),
  widgetId: z.string().optional(),
  presetId: z.string().optional(),
  x: z.number().int().gte(0).optional(),
  y: z.number().int().gte(0).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
// Placements are moved/resized in place; content and id are immutable.
const placementPatchBaseSchema = z.object({
  x: z.number().int().gte(0).optional(),
  y: z.number().int().gte(0).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
const dashboardWidgetPatchBaseSchema = z.object({
  widgetId: z.string(),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  view: z
    .enum([
      "observations",
      "scores-numeric",
      "scores-boolean",
      "scores-categorical",
      "billable-units",
    ])
    .optional(),
  dimensions: z.array(z.object({ field: z.string() })).optional(),
  metrics: z
    .array(z.object({ measure: z.string(), agg: metricAggregations }))
    .optional(),
  filters: z.array(DashboardWidgetFilterBaseSchema).optional(),
  chartType: z.enum(DashboardWidgetChartType).optional(),
  chartConfig: DashboardWidgetChartConfigBaseSchema.optional(),
});
const classicPlacementBaseSchema = placementCreateBaseSchema.required({
  id: true,
  x: true,
  y: true,
  width: true,
  height: true,
});
const dashboardDefinitionBaseSchema = z.object({
  widgets: z.array(classicPlacementBaseSchema),
});
const dashboardWriteDefinition = PostUnstableDashboardBody.shape.definition
  .unwrap()
  .strict()
  .optional();
const dashboardPatchBaseSchema = z.object({
  dashboardId: z.string(),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  filters: z.array(z.object({}).loose()).optional(),
  definition: dashboardDefinitionBaseSchema.optional(),
});
const dashboardCreateBaseSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  filters: z.array(z.object({}).loose()).optional(),
  definition: dashboardDefinitionBaseSchema.optional(),
});
// NOTE: object-level refinements do not survive `.shape` spreads, so every
// schema built via `.extend(x.shape)` below must re-apply them explicitly.
const requirePlacementIds = (
  placement: z.infer<typeof placementCreateBaseSchema>,
  ctx: z.RefinementCtx,
) => {
  if (placement.type === "widget" && !placement.widgetId)
    ctx.addIssue({
      code: "custom",
      path: ["widgetId"],
      message: "widgetId is required for widget placements",
    });
  if (placement.type === "preset" && !placement.presetId)
    ctx.addIssue({
      code: "custom",
      path: ["presetId"],
      message: "presetId is required for preset placements",
    });
};
const requirePatchField =
  (idKeys: string[]) =>
  (value: Record<string, unknown>, ctx: z.RefinementCtx) => {
    const patchKeys = Object.keys(value).filter(
      (key) => !idKeys.includes(key) && value[key] !== undefined,
    );
    if (patchKeys.length === 0)
      ctx.addIssue({
        code: "custom",
        message: "At least one field is required",
      });
  };
// Extract the placement fields from an MCP add-placement input (which also
// carries dashboardId).
const toPlacementCreate = (
  placement: z.infer<typeof placementCreateBaseSchema>,
) =>
  placement.type === "widget"
    ? {
        type: "widget" as const,
        id: placement.id,
        widgetId: placement.widgetId!,
        x: placement.x,
        y: placement.y,
        width: placement.width,
        height: placement.height,
      }
    : {
        type: "preset" as const,
        id: placement.id,
        presetId: placement.presetId!,
        x: placement.x,
        y: placement.y,
        width: placement.width,
        height: placement.height,
      };

export const [listDashboardWidgetsTool, handleListDashboardWidgets] =
  defineTool({
    name: "listDashboardWidgets",
    description: "List dashboard widgets in the current project.",
    action: "dashboards:read",
    baseSchema: GetUnstableDashboardWidgetsQuery,
    inputSchema: GetUnstableDashboardWidgetsQuery,
    annotations: { readOnlyHint: true },
    handler: (input, context) =>
      runMcpTool({
        spanName: "mcp.dashboard_widgets.list",
        context,
        fn: async () => {
          const result = await listPublicDashboardWidgets({
            projectId: context.projectId,
            ...input,
          });
          return {
            ...result,
            data: result.data.map((widget) => ({
              ...widget,
              url: buildDashboardWidgetUrl({
                projectId: context.projectId,
                widgetId: widget.id,
              }),
            })),
          };
        },
      }),
  });
export const [getDashboardWidgetTool, handleGetDashboardWidget] = defineTool({
  name: "getDashboardWidget",
  description: "Get a dashboard widget by ID.",
  action: "dashboards:read",
  baseSchema: DashboardWidgetIdQuery,
  inputSchema: DashboardWidgetIdQuery,
  annotations: { readOnlyHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboard_widgets.get",
      context,
      fn: async () => {
        const author = await getDashboardAuthoringUser(context);
        const widget = author
          ? await DashboardService.getWidget(input.widgetId, context.projectId)
          : undefined;
        return {
          ...(widget
            ? toApiDashboardWidgetRead(widget)
            : await getPublicDashboardWidget({
                projectId: context.projectId,
                widgetId: input.widgetId,
              })),
          ...(widget ? { readOnly: widget.owner === "LANGFUSE" } : {}),
          url: buildDashboardWidgetUrl({
            projectId: context.projectId,
            widgetId: input.widgetId,
          }),
        };
      },
    }),
});
export const [updateDashboardWidgetTool, handleUpdateDashboardWidget] =
  defineTool({
    name: "updateDashboardWidget",
    description: "Partially update a dashboard widget.",
    action: "dashboards:CUD",
    baseSchema: dashboardWidgetPatchBaseSchema,
    inputSchema: DashboardWidgetIdQuery.and(PatchUnstableDashboardWidgetBody),
    annotations: { destructiveHint: true },
    handler: ({ widgetId, ...patch }, context) =>
      runMcpTool({
        spanName: "mcp.dashboard_widgets.update",
        context,
        fn: async () =>
          updatePublicDashboardWidget({
            projectId: context.projectId,
            widgetId,
            input: patch,
            auditScope: auditScope(context),
          }),
      }),
  });
export const [deleteDashboardWidgetTool, handleDeleteDashboardWidget] =
  defineTool({
    name: "deleteDashboardWidget",
    description:
      "Delete a dashboard widget. It must first be removed from every dashboard placement.",
    action: "dashboards:CUD",
    baseSchema: DashboardWidgetIdQuery,
    inputSchema: DashboardWidgetIdQuery,
    annotations: { destructiveHint: true },
    handler: (input, context) =>
      runMcpTool({
        spanName: "mcp.dashboard_widgets.delete",
        context,
        fn: async () => {
          await deletePublicDashboardWidget({
            projectId: context.projectId,
            widgetId: input.widgetId,
            auditScope: auditScope(context),
          });
          return { message: "Dashboard widget successfully deleted" };
        },
      }),
  });

export const [listDashboardsTool, handleListDashboards] = defineTool({
  name: "listDashboards",
  description:
    "List project dashboards. When the new dashboard feature is enabled in Halo, also includes read-only Langfuse-managed examples. Inspect owner/readOnly before changing a dashboard.",
  action: "dashboards:read",
  baseSchema: GetUnstableDashboardsQuery,
  inputSchema: GetUnstableDashboardsQuery,
  annotations: { readOnlyHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboards.list",
      context,
      fn: async () => {
        const author = await getDashboardAuthoringUser(context);
        if (author) {
          const managed = await DashboardService.listDashboards({
            projectId: context.projectId,
            ...input,
          });
          return {
            data: await Promise.all(
              managed.dashboards.map(async (dashboard) => ({
                ...toApiDashboard(
                  await resolveCuratedDashboard(
                    dashboard,
                    true,
                    author.v4BetaEnabled,
                  ),
                ),
                owner: dashboard.owner,
                readOnly: dashboard.owner === "LANGFUSE",
                url: buildDashboardUrl({
                  projectId: context.projectId,
                  dashboardId: dashboard.id,
                }),
              })),
            ),
            meta: {
              page: input.page,
              limit: input.limit,
              totalItems: managed.totalCount,
              totalPages: Math.ceil(managed.totalCount / input.limit),
            },
          };
        }
        const result = await listPublicDashboards({
          projectId: context.projectId,
          ...input,
        });
        return {
          ...result,
          data: result.data.map((dashboard) => ({
            ...dashboard,
            url: buildDashboardUrl({
              projectId: context.projectId,
              dashboardId: dashboard.id,
            }),
          })),
        };
      },
    }),
});
export const [getDashboardTool, handleGetDashboard] = defineTool({
  name: "getDashboard",
  action: "dashboards:read",
  description:
    "Get a project dashboard by ID, or a read-only Langfuse-managed example when the new dashboard feature is enabled in Halo. Its definition.widgets array places widgets and presets on a 12-column grid. To copy a managed example, first getDashboardWidget for each unique widgetId, save each definition with saveDashboardWidget without widgetId or expectedRevision, then createDashboard with the returned project widget IDs and original placement coordinates. Do not reuse managed widget IDs for an editable copy. See getDashboardWidgetGuide.",
  baseSchema: DashboardIdQuery,
  inputSchema: DashboardIdQuery,
  annotations: { readOnlyHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboards.get",
      context,
      fn: async () => {
        const author = await getDashboardAuthoringUser(context);
        if (author) {
          const dashboard = await DashboardService.getDashboard(
            input.dashboardId,
            context.projectId,
          );
          if (!dashboard)
            throw new LangfuseNotFoundError("Dashboard not found");
          return {
            ...toApiDashboard(
              await resolveCuratedDashboard(
                dashboard,
                true,
                author.v4BetaEnabled,
              ),
            ),
            owner: dashboard.owner,
            readOnly: dashboard.owner === "LANGFUSE",
            url: buildDashboardUrl({
              projectId: context.projectId,
              dashboardId: dashboard.id,
            }),
          };
        }
        return {
          ...(await getPublicDashboard({
            projectId: context.projectId,
            dashboardId: input.dashboardId,
          })),
          url: buildDashboardUrl({
            projectId: context.projectId,
            dashboardId: input.dashboardId,
          }),
        };
      },
    }),
});
export const [createDashboardTool, handleCreateDashboard] = defineTool({
  name: "createDashboard",
  description: "Create a dashboard with saved widget or preset placements.",
  action: "dashboards:CUD",
  baseSchema: dashboardCreateBaseSchema,
  inputSchema: PostUnstableDashboardBody.extend({
    definition: dashboardWriteDefinition,
  }),
  annotations: { destructiveHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboards.create",
      context,
      fn: () =>
        createPublicDashboard({
          projectId: context.projectId,
          input,
          auditScope: auditScope(context),
        }),
    }),
});
export const [updateDashboardTool, handleUpdateDashboard] = defineTool({
  name: "updateDashboard",
  description:
    "Update dashboard metadata, filters, or the complete definition.widgets placement list.",
  action: "dashboards:CUD",
  baseSchema: dashboardPatchBaseSchema,
  inputSchema: DashboardIdQuery.extend({
    ...PatchUnstableDashboardBody.shape,
    definition: dashboardWriteDefinition,
  }).superRefine(requirePatchField(["dashboardId"])),
  annotations: { destructiveHint: true },
  handler: ({ dashboardId, ...patch }, context) =>
    runMcpTool({
      spanName: "mcp.dashboards.update",
      context,
      fn: () =>
        updatePublicDashboard({
          projectId: context.projectId,
          dashboardId,
          input: patch,
          auditScope: auditScope(context),
        }),
    }),
});
export const [deleteDashboardTool, handleDeleteDashboard] = defineTool({
  name: "deleteDashboard",
  description: "Delete an editable dashboard.",
  action: "dashboards:CUD",
  baseSchema: DashboardIdQuery,
  inputSchema: DashboardIdQuery,
  annotations: { destructiveHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboards.delete",
      context,
      fn: async () => {
        await deletePublicDashboard({
          projectId: context.projectId,
          dashboardId: input.dashboardId,
          auditScope: auditScope(context),
        });
        return { message: "Dashboard successfully deleted" };
      },
    }),
});

const placementQuery = DashboardIdQuery.extend({ placementId: z.string() });
export const [addDashboardPlacementTool, handleAddDashboardPlacement] =
  defineTool({
    name: "addDashboardPlacement",
    action: "dashboards:CUD",
    description:
      "Add a widget or preset placement to a dashboard's 12-column grid. " +
      "Prefer omitting id and position: the server generates an id and " +
      "appends the tile below existing ones at the default 6x6 size. Explicit " +
      "positions are not checked for overlap. After adding, call getDashboard " +
      "to verify the full grid arrangement; use updateDashboardPlacement to " +
      "move or resize the new tile when needed. Returns the created placement.",
    baseSchema: DashboardIdQuery.extend(placementCreateBaseSchema.shape),
    inputSchema: DashboardIdQuery.extend(
      placementCreateBaseSchema.shape,
    ).superRefine(requirePlacementIds),
    annotations: { destructiveHint: true },
    handler: (input, context) =>
      runMcpTool({
        spanName: "mcp.dashboards.placements.add",
        context,
        fn: () =>
          addPublicDashboardPlacement({
            projectId: context.projectId,
            dashboardId: input.dashboardId,
            placement: toPlacementCreate(input),
            auditScope: auditScope(context),
          }),
      }),
  });
export const [updateDashboardPlacementTool, handleUpdateDashboardPlacement] =
  defineTool({
    name: "updateDashboardPlacement",
    action: "dashboards:CUD",
    description:
      "Move or resize an existing dashboard placement on the 12-column " +
      "grid. Pass any of x, y (top-left cell), width, height (in cells); " +
      "omitted fields keep their current value. The placement's content " +
      "and id cannot change. Use getDashboard to read the current layout " +
      "first. Overlaps are not checked. Returns the updated placement.",
    baseSchema: placementQuery.extend(placementPatchBaseSchema.shape),
    inputSchema: placementQuery
      .extend(placementPatchBaseSchema.shape)
      .superRefine(requirePatchField(["dashboardId", "placementId"])),
    annotations: { destructiveHint: true },
    handler: ({ dashboardId, placementId, ...patch }, context) =>
      runMcpTool({
        spanName: "mcp.dashboards.placements.update",
        context,
        fn: () =>
          updatePublicDashboardPlacement({
            projectId: context.projectId,
            dashboardId,
            placementId,
            placement: patch,
            auditScope: auditScope(context),
          }),
      }),
  });
export const [deleteDashboardPlacementTool, handleDeleteDashboardPlacement] =
  defineTool({
    name: "deleteDashboardPlacement",
    description:
      "Remove a placement from a dashboard without deleting the underlying widget.",
    action: "dashboards:CUD",
    baseSchema: placementQuery,
    inputSchema: placementQuery,
    annotations: { destructiveHint: true },
    handler: (input, context) =>
      runMcpTool({
        spanName: "mcp.dashboards.placements.delete",
        context,
        fn: () =>
          deletePublicDashboardPlacement({
            projectId: context.projectId,
            dashboardId: input.dashboardId,
            placementId: input.placementId,
            auditScope: auditScope(context),
          }),
      }),
  });
