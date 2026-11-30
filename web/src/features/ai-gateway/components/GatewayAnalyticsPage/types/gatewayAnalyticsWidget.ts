import type {
  DimensionName,
  MeasureName,
  QueryType,
  TypedFilter,
} from "@langfuse/shared/query";

import type { WidgetExportSource } from "@/src/features/widgets/utils/import-export-utils";

/** Which name lookup turns the first dimension's IDs into readable labels. */
export type GatewayAnalyticsLabelSource = "apiKeys" | "users";

/**
 * A saved dashboard widget's configuration plus its place on the page. Its
 * view is the v2 observations view, whose fields its dimensions, measures and
 * filters name.
 */
export type GatewayAnalyticsWidget = Omit<
  WidgetExportSource,
  "view" | "dimensions" | "metrics" | "filters"
> & {
  view: "observations";
  dimensions: { field: DimensionName<"observations", "v2"> }[];
  metrics: (Omit<WidgetExportSource["metrics"][number], "measure"> & {
    measure: MeasureName<"observations", "v2">;
  })[];
  filters: TypedFilter<"observations", "v2">[];
  id: string;
  dimensionLabels?: GatewayAnalyticsLabelSource;
  size: "small" | "medium" | "full";
};

/** Time bucket of a time series widget; `auto` picks one from the time range. */
export type GatewayAnalyticsGranularity = NonNullable<
  QueryType["timeDimension"]
>["granularity"];
