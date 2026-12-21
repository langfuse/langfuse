import { METRIC_STRIP_BAR_COLORS } from "@/src/components/metric-strip/barColor";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { type MeasureName, type ViewVersion } from "@langfuse/shared/query";
import {
  type ScoreOutlierAggKey,
  type ScoreOutlierMetricKey,
} from "@/src/features/scores-chart-view/types";

type ScoreOutlierAggregationDef = {
  /** The user-facing option key (currently 1:1 with the query aggregation). */
  key: ScoreOutlierAggKey;
  /** The executeQuery aggregation this option lowers to. */
  queryAggregation: "count" | "avg" | "min" | "max";
};

export type ScoreOutlierMetricDef = {
  shortLabel: string;
  /** First entry is the default. */
  aggregations: readonly ScoreOutlierAggregationDef[];
  /** The executeQuery measure name on the `scores-numeric` view. */
  measure: MeasureName<"scores-numeric", ViewVersion>;
  /** Raw result value -> plotted unit (identity for both current metrics). */
  fromRaw: (raw: number) => number;
  format: (value: number) => string;
  /** SVG bar color. */
  color: string;
};

/**
 * The metrics the scores outlier strip can plot — mirrors the observations
 * strip's `OUTLIER_STRIP_METRICS` (`@/src/features/events/components/outlier-strip`),
 * trimmed to the two measures the `scores-numeric` view exposes. `min`/`max`
 * are offered instead of the observations strip's percentiles: a p95 of a
 * handful of scores per bucket is rarely meaningful, while a bucket's
 * min/max value is.
 */
export const SCORE_OUTLIER_STRIP_METRICS = {
  count: {
    shortLabel: "Count",
    measure: "count",
    aggregations: [{ key: "count", queryAggregation: "count" }],
    fromRaw: (raw) => raw,
    format: (value) =>
      formatNumber(value, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }),
    color: METRIC_STRIP_BAR_COLORS.indigo,
  },
  value: {
    shortLabel: "Value",
    measure: "value",
    aggregations: [
      { key: "avg", queryAggregation: "avg" },
      { key: "min", queryAggregation: "min" },
      { key: "max", queryAggregation: "max" },
    ],
    fromRaw: (raw) => raw,
    format: (value) =>
      formatNumber(value, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    color: METRIC_STRIP_BAR_COLORS.violet,
  },
} satisfies Record<ScoreOutlierMetricKey, ScoreOutlierMetricDef>;
