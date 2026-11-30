import { z } from "zod";
import {
  legacyMultiQueryConfigSchema,
  multiQueryConfigSchema,
  multiQueryConfigSaveSchema,
  flattenMultiQueryTab,
} from "./multiQuery";
import { persistedWidgetViewToQueryView } from "../query/types";
import type { FilterState } from "../../types";

export const dashboardMarkdownConfigSchema = z.object({
  title: z.string().max(255),
  content: z.string().max(100_000),
});

const markdownDefinition = z.object({
  version: z.literal(1),
  kind: z.literal("markdown"),
  config: dashboardMarkdownConfigSchema,
});
const chartDefinition = z.object({
  version: z.literal(2),
  kind: z.literal("multiQuery"),
  config: multiQueryConfigSchema,
});

const legacyChartDefinition = chartDefinition.extend({
  version: z.literal(1),
  config: legacyMultiQueryConfigSchema,
});

export const widgetDefinitionSchema = z.union([
  legacyChartDefinition,
  markdownDefinition,
  chartDefinition,
]);
export const widgetDefinitionSaveSchema = z.discriminatedUnion("kind", [
  markdownDefinition,
  chartDefinition.extend({ config: multiQueryConfigSaveSchema }),
]);
export type WidgetDefinition = z.infer<typeof widgetDefinitionSchema>;
export type EditableWidgetDefinition = z.infer<
  typeof widgetDefinitionSaveSchema
>;

/** A multi-chart record must be split before a single-widget write can preserve it. */
export function toEditableWidgetDefinition(
  definition: WidgetDefinition,
): EditableWidgetDefinition {
  if (definition.kind === "multiQuery" && definition.version === 1) {
    if (definition.config.tabs.length !== 1)
      throw new Error(
        "Convert this widget to separate charts on its dashboard before copying or importing it.",
      );
    return widgetDefinitionSaveSchema.parse({
      version: 2,
      kind: "multiQuery",
      config: flattenMultiQueryTab(
        definition.config,
        definition.config.tabs[0],
      ),
    });
  }
  return widgetDefinitionSaveSchema.parse(definition);
}

/** Interpret a classic saved widget without changing its stored record. */
export function toWidgetDefinition(widget: {
  name: string;
  description: string;
  view: string;
  metrics: { measure: string; agg: string }[];
  dimensions: { field: string }[];
  filters: FilterState;
  chartType: string;
  chartConfig?: {
    type?: string;
    row_limit?: number;
    bins?: number;
    show_value_labels?: boolean;
    defaultSort?: { column: string; order: "ASC" | "DESC" };
  };
  definition?: unknown;
}): WidgetDefinition {
  if (widget.definition != null)
    return widgetDefinitionSchema.parse(widget.definition);
  const view =
    persistedWidgetViewToQueryView[
      widget.view as keyof typeof persistedWidgetViewToQueryView
    ] ?? widget.view;
  return widgetDefinitionSchema.parse({
    version: 2,
    kind: "multiQuery",
    config: {
      title: widget.name,
      description: widget.description,
      queries: [
        {
          id: "a",
          label: widget.name.slice(0, 100),
          view,
          metrics: widget.metrics.map((metric, index) => ({
            id: `m${index}`,
            measure: metric.measure,
            aggregation: metric.agg,
          })),
          dimensions: widget.dimensions,
          filters: widget.filters,
        },
      ],
      display: {
        chartType: widget.chartType,
        rowLimit: widget.chartConfig?.row_limit,
        bins: widget.chartConfig?.bins,
        defaultSort: widget.chartConfig?.defaultSort,
        showValueLabels: widget.chartConfig?.show_value_labels,
      },
    },
  });
}
