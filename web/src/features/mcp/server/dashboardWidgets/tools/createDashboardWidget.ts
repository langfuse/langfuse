import { z } from "zod";
import {
  DashboardWidgetChartType,
  InvalidRequestError,
} from "@langfuse/shared";
import { chartThresholdListSchema } from "@langfuse/shared/dashboards";
import { metricAggregations } from "@langfuse/shared/query";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { MAX_PIVOT_TABLE_DIMENSIONS } from "@/src/features/widgets/utils/pivot-table-utils";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import { getWidgetImportFilterConfig } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { StructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";
import {
  type PostUnstableDashboardWidgetBody,
  PostUnstableDashboardWidgetView,
} from "@/src/features/public-api/types/unstable-dashboard-widgets";
import {
  widgetDefinitionInput,
  widgetCreateInput,
  saveMcpWidget,
} from "../widgetContract";

const DashboardWidgetFilterBaseSchema = z
  .object({
    column: z.string(),
    operator: z.string(),
    type: z.string(),
    value: z.any().optional(),
    key: z.string().optional(),
  })
  .loose();

const DashboardWidgetChartConfigBaseSchema = z.object({
  type: z.enum(DashboardWidgetChartType).optional(),
  row_limit: z.number().int().positive().max(1000).optional(),
  show_value_labels: z.boolean().optional(),
  bins: z.number().int().min(1).max(100).optional(),
  thresholds: chartThresholdListSchema
    .optional()
    .describe(
      "NUMBER tile thresholds in the chart threshold shape: value, operator (GT, GTE, LT, LTE, EQ, NEQ), Tailwind colour, and optional label. Compared with the raw metric. A strict operator leaves an equal value in the less severe band.",
    ),
  defaultSort: z
    .object({
      column: z.string(),
      order: z.enum(["ASC", "DESC"]),
    })
    .optional(),
});

/** A widget definition; renderWidget charts the same shape ad hoc. */
export const CreateDashboardWidgetBaseSchema = z.object({
  name: z.string().min(1).describe("Human-readable widget name."),
  description: z
    .string()
    .optional()
    .describe("Human-readable widget description. Defaults to empty."),
  view: PostUnstableDashboardWidgetView.describe(
    "Data view for the widget. Traces widgets are not supported by this unstable API.",
  ),
  dimensions: z
    .array(z.object({ field: z.string().min(1) }))
    .max(MAX_PIVOT_TABLE_DIMENSIONS, {
      error: `A pivot table supports at most ${MAX_PIVOT_TABLE_DIMENSIONS} dimensions.`,
    })
    .describe(
      `Breakdown dimensions. Pivot tables support at most ${MAX_PIVOT_TABLE_DIMENSIONS} dimensions. Non-pivot charts support at most one dimension.`,
    ),
  metrics: z
    .array(
      z.object({
        measure: z.string().min(1),
        agg: metricAggregations,
      }),
    )
    .min(1)
    .describe("Measures and aggregations to plot."),
  filters: z
    .array(DashboardWidgetFilterBaseSchema)
    .describe(
      "Widget filters in the same shape as exported dashboard widget JSON.",
    ),
  chartType: z.enum(DashboardWidgetChartType),
  chartConfig: DashboardWidgetChartConfigBaseSchema.optional().describe(
    "Chart-specific config. Optional; type defaults to chartType and must match it when given.",
  ),
});

export const throwActionableDashboardWidgetError = (
  error: unknown,
  input: z.infer<typeof PostUnstableDashboardWidgetBody>,
): never => {
  if (!(error instanceof StructuredPublicApiError)) throw error;

  const field = error.details?.field;
  const allowedValues =
    error.details?.allowedValues ??
    (field === "filters"
      ? Array.from(getWidgetImportFilterConfig(input.view).allowedColumns)
      : []);
  const fieldLabel = (() => {
    if (field?.startsWith("dimensions")) {
      return "dimensions";
    }
    if (field?.endsWith(".agg")) {
      return "aggregations";
    }
    if (field?.endsWith(".measure")) {
      return "measures";
    }
    if (field === "filters") {
      return "filter columns";
    }
    return "values";
  })();
  const supportedValuesHint =
    allowedValues.length > 0
      ? ` Supported ${fieldLabel} for "${input.view}": ${allowedValues.join(", ")}.`
      : "";

  throw new InvalidRequestError(
    `${error.message}.${supportedValuesHint} Call getMetricsSchema with view "${input.view}" for broader query schema details; use the widget-compatible values listed above when present.`,
  );
};

export const [createDashboardWidgetTool, handleCreateDashboardWidget] =
  defineTool({
    name: "createDashboardWidget",
    action: "dashboards:CUD",
    description:
      "Create a chart or Markdown widget using {definition: {schemaVersion: 1, kind, config}}. Read getDashboardWidgetGuide first. Classic view/metrics/chartType inputs are not accepted: use one query in a multiQuery definition instead. Place the returned id on a dashboard with addDashboardPlacement. Does the same as saveDashboardWidget without widgetId. Halo writes require approval.",
    baseSchema: z.strictObject({ definition: widgetDefinitionInput }),
    inputSchema: widgetCreateInput,
    annotations: { destructiveHint: true },
    handler: (input, context) =>
      runMcpTool({
        spanName: "mcp.dashboard_widgets.create",
        context,
        fn: async () => {
          const result = await saveMcpWidget(
            input,
            context,
            "createDashboardWidget",
          );
          return { ...result.widget, url: result.url };
        },
      }),
  });
