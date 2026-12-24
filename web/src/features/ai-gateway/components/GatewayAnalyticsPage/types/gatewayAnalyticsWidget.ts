import type { MultiQueryConfig } from "@langfuse/shared/dashboards";
import type {
  DimensionName,
  MeasureName,
  QueryType,
  TypedFilter,
} from "@langfuse/shared/query";

import type { GATEWAY_GROUP_SPEND_DIMENSION } from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";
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
  // The group spend chart's rows carry the synthetic group dimension, which
  // the server tags on; it is not a field of the view.
  dimensions: {
    field:
      | DimensionName<"observations", "v2">
      | typeof GATEWAY_GROUP_SPEND_DIMENSION;
  }[];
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

/** A multi-query dashboard card and its grid placement on the Overview page. */
export type GatewayMcpAnalyticsWidget = {
  id: string;
  size: GatewayAnalyticsWidget["size"];
  config: MultiQueryConfig;
};
