import { DashboardWidgetChartType, DashboardWidgetViews } from "@prisma/client";
import { z } from "zod";
import { singleFilterList } from "../../../interfaces/filters";
import {
  widgetDefinitionSchema,
  DashboardDefinitionSchema,
} from "../../../features/dashboards";
import { chartThresholdListSchema } from "../../../features/dashboards/chartThreshold";
import {
  persistedWidgetViewToQueryView,
  type views,
} from "../../../features/query";

export {
  DashboardDefinitionWidgetWidgetSchema,
  DashboardDefinitionPresetWidgetSchema,
  DashboardDefinitionWidgetSchema,
  DashboardDefinitionSchema,
  type DashboardDefinition,
} from "../../../features/dashboards";

/**
 * Maps the persisted Prisma enum to the query model's public view id. The map
 * itself is client-safe (`persistedWidgetViewToQueryView`); the `satisfies`
 * here is what keeps it exhaustive against the Prisma enum.
 */
export const dashboardWidgetViewToQueryView =
  persistedWidgetViewToQueryView satisfies Record<
    DashboardWidgetViews,
    z.infer<typeof views>
  >;

/** Maps the query model's public view id to the persisted Prisma enum. */
export const queryViewToDashboardWidgetView = {
  traces: DashboardWidgetViews.TRACES,
  observations: DashboardWidgetViews.OBSERVATIONS,
  "scores-numeric": DashboardWidgetViews.SCORES_NUMERIC,
  "scores-boolean": DashboardWidgetViews.SCORES_BOOLEAN,
  "scores-categorical": DashboardWidgetViews.SCORES_CATEGORICAL,
  "billable-units": DashboardWidgetViews.BILLABLE_UNITS,
} as const satisfies Record<z.infer<typeof views>, DashboardWidgetViews>;

export const BaseTimeSeriesChartConfig = z.object({});
export const BaseTotalValueChartConfig = z.object({
  row_limit: z.number().int().positive().lte(1000).optional(),
});

const chartYScale = z.enum(["linear", "log"]).optional();

export const LineChartTimeSeriesConfig = BaseTimeSeriesChartConfig.extend({
  type: z.literal("LINE_TIME_SERIES"),
  yScale: chartYScale,
});
export const BarChartTimeSeriesConfig = BaseTimeSeriesChartConfig.extend({
  type: z.literal("BAR_TIME_SERIES"),
});
export const AreaChartTimeSeriesConfig = BaseTimeSeriesChartConfig.extend({
  type: z.literal("AREA_TIME_SERIES"),
  yScale: chartYScale,
});

export const HorizontalBarChartConfig = BaseTotalValueChartConfig.extend({
  type: z.literal("HORIZONTAL_BAR"),
  show_value_labels: z.boolean().optional(),
});
export const VerticalBarChartConfig = BaseTotalValueChartConfig.extend({
  type: z.literal("VERTICAL_BAR"),
  yScale: chartYScale,
});
export const PieChartConfig = BaseTotalValueChartConfig.extend({
  type: z.literal("PIE"),
});

export const BigNumberChartConfig = BaseTotalValueChartConfig.extend({
  type: z.literal("NUMBER"),
  thresholds: chartThresholdListSchema.optional(),
});

export const HistogramChartConfig = BaseTotalValueChartConfig.extend({
  type: z.literal("HISTOGRAM"),
  bins: z.number().int().min(1).max(100).optional().default(10),
});

export const PivotTableChartConfig = BaseTotalValueChartConfig.extend({
  type: z.literal("PIVOT_TABLE"),
  defaultSort: z
    .object({
      column: z.string(),
      order: z.enum(["ASC", "DESC"]),
    })
    .optional(),
});

// Define dimension schema
export const DimensionSchema = z.object({
  field: z.string(),
});

// Define metric schema
export const MetricSchema = z.object({
  measure: z.string(),
  agg: z.string(),
});

// Define chart config schema based on chart type
export const ChartConfigSchema = z.discriminatedUnion("type", [
  LineChartTimeSeriesConfig,
  BarChartTimeSeriesConfig,
  AreaChartTimeSeriesConfig,
  HorizontalBarChartConfig,
  VerticalBarChartConfig,
  PieChartConfig,
  BigNumberChartConfig,
  HistogramChartConfig,
  PivotTableChartConfig,
]);

export const OwnerEnum = z.enum(["PROJECT", "LANGFUSE"]);

// Define the dashboard domain object
export const DashboardDomainSchema = z.object({
  id: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  projectId: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  definition: DashboardDefinitionSchema,
  // Persisted filters may predate the `is set` operator and use the legacy
  // metadata `contains ""` key-presence idiom; coerce it before validation.
  filters: singleFilterList.default([]),
  defaultDateRange: z.string().nullable().default(null),
  owner: OwnerEnum,
});

// Define the dashboard list response
export const DashboardListResponseSchema = z.object({
  dashboards: z.array(DashboardDomainSchema),
  totalCount: z.number(),
});

// Define the widget domain object
export const WidgetDomainSchema = z.object({
  invalid: z.literal(false).optional(),
  id: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  createdBy: z.string().nullable(),
  updatedBy: z.string().nullable(),
  projectId: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  view: z.enum(DashboardWidgetViews),
  dimensions: z.array(DimensionSchema),
  metrics: z.array(MetricSchema),
  filters: singleFilterList,
  chartType: z.enum(DashboardWidgetChartType),
  chartConfig: ChartConfigSchema,
  definition: widgetDefinitionSchema.nullish(),
  revision: z.number().int().nonnegative().optional(),
  // Lowest query-engine version required by the persisted widget definition.
  minVersion: z.number().int().default(1),
  owner: OwnerEnum,
});

export const InvalidWidgetDomainSchema = WidgetDomainSchema.extend({
  invalid: z.literal(true),
  revision: z.number().int().optional(),
  view: z.string(),
  chartType: z.string(),
  dimensions: z.unknown(),
  metrics: z.unknown(),
  filters: z.unknown(),
  chartConfig: z.unknown(),
  definition: z.unknown(),
});

const WidgetReadDomainSchema = z.discriminatedUnion("invalid", [
  WidgetDomainSchema,
  InvalidWidgetDomainSchema,
]);

// Define create widget input schema
export const CreateWidgetInputSchema = z.object({
  name: z.string().min(1, "Widget name is required"),
  description: z.string(),
  view: z.enum(DashboardWidgetViews),
  dimensions: z.array(DimensionSchema),
  metrics: z.array(MetricSchema),
  filters: singleFilterList,
  chartType: z.enum(DashboardWidgetChartType),
  chartConfig: ChartConfigSchema,
});

// Define the widget list response
export const WidgetListResponseSchema = z.object({
  widgets: z.array(WidgetReadDomainSchema),
  totalCount: z.number(),
});

// Export types derived from schemas
export type DashboardDomain = z.infer<typeof DashboardDomainSchema>;
export type DashboardListResponse = z.infer<typeof DashboardListResponseSchema>;
export type WidgetDomain = z.infer<typeof WidgetDomainSchema>;
export type WidgetReadDomain = z.infer<typeof WidgetReadDomainSchema>;
export type CreateWidgetInput = z.infer<typeof CreateWidgetInputSchema>;
export type WidgetListResponse = z.infer<typeof WidgetListResponseSchema>;
