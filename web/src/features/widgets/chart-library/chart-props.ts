import type { ComponentType, ReactNode } from "react";
import { type ChartThreshold } from "@langfuse/shared/dashboards";

export type { ChartThreshold };

export interface DataPoint {
  time_dimension: string | undefined;
  dimension: string | undefined;
  /**
   * `null` means "measured nothing here": the bucket exists but the metric has
   * no honest value (e.g. an average over zero events). Time-series charts
   * render it as a gap; it is never coerced to `0`. A point with `null` metric
   * AND no dimension is a pure bucket marker — it keeps the bucket on the time
   * axis without contributing a series. (LFE-10694)
   */
  metric: number | null | Array<Array<number>>;
}

/**
 * What a time-series chart shows for a (bucket, series) cell that has no data
 * point:
 * - `"zero"`: additive metrics (counts, sums) — zero events happened, so the
 *   honest value is a real `0` and the line stays continuous.
 * - `"gap"`: non-additive metrics (avg/min/max/percentiles) — no honest value
 *   exists, so the cell becomes `null` and the line breaks instead of
 *   fabricating a trend across the gap.
 *
 * The choice is a property of the metric's aggregation and is decided by the
 * caller (who knows it), not the chart. Defaults to `"gap"` — never invent a
 * number. (LFE-10694, manifesto V2)
 */
export type MissingBucketValue = "zero" | "gap";
/** Per-series policies let metrics with different aggregation semantics share a chart. */
export type MissingBucketPolicy =
  | MissingBucketValue
  | Readonly<Record<string, MissingBucketValue>>;

/**
 * Whether a time-series chart shows its legend (always rendered below the
 * plot):
 * - `"auto"` (default): only when the chart draws more than one series — a
 *   multi-series chart is unreadable without one, while a single-series legend
 *   just echoes the card title.
 * - `"below"`: always.
 * - `"none"`: never.
 * (LFE-10576)
 */
export type LegendPosition = "auto" | "below" | "none";

/**
 * Whether a chart legend shows a per-series summary across its time buckets:
 * - `"sum"`: the additive total (event counts, token totals, cost) — reconciles
 *   with the card's headline number.
 * - `"none"`: no per-series summary (default).
 *
 * Only additive metrics get a legend value. A summary is deliberately *not*
 * offered for non-additive metrics (latency percentiles, scores): a cross-bucket
 * sum is meaningless for them, a correct average can't be computed here because
 * the upstream pipeline pads missing buckets with real `0`s (it would deflate the
 * mean), and an unlabeled non-sum number reads ambiguously. Such charts show the
 * bare series name (the `"none"` default). The mode is chosen per call-site
 * because additivity is a property of the metric's aggregation, decided upstream
 * of the chart. (LFE-10498, LFE-10549)
 */
type LegendSummaryMode = "sum" | "none";

/**
 * How clicking a legend entry behaves on a multi-series time chart:
 * - `"highlight"` (default): clicking a series focuses it and mutes the rest;
 *   clicking again clears. All series stay rendered. (Historical behavior.)
 * - `"toggle"`: clicking a series shows/hides it; hidden series are dropped from
 *   the plot and greyed in the legend. Pairs with `maxVisibleSeries` to tame
 *   overloaded charts by hiding the long tail by default. (LFE-10549)
 */
type LegendInteraction = "highlight" | "toggle";

export interface FormattedMetric {
  negative?: boolean;
  prefix?: string;
  main: string;
  suffix?: string;
}

export type MetricUnit = "USD" | "milliseconds" | "tokens" | "traces";

export type FormatMetricOptions = {
  unit?: MetricUnit;
  style: "full" | "compact";
  maxCharacters?: number;
  /**
   * `"cents"` rounds USD to two decimals and shows non-zero values below one
   * cent as `<$0.01`. By default values under $5 keep up to six decimals.
   */
  usdPrecision?: "cents";
};

export type MetricFormatterFunction = (
  value: number,
  options: FormatMetricOptions,
) => FormattedMetric;

/** What a clicked dashboard bar stands for. Dimension text is the chart label. */
export type WidgetBarSelection = {
  /** Categorical bar. Absent when that bar is the chart's empty bucket. */
  dimension?: string;
  /** Time-series bucket key, the chart's `time_dimension`. */
  time?: string;
  /** Time-series breakdown label. `"n/a"` is the empty bucket. */
  seriesId?: string;
};

export interface ChartProps {
  data: DataPoint[];
  config?: {
    [key: string]: {
      label?: ReactNode;
      icon?: ComponentType;
    } & (
      | { color?: string; theme?: never }
      | { color?: never; theme: Record<"light" | "dark", string> }
    );
  };
  accessibilityLayer?: boolean;
  metricFormatter?: MetricFormatterFunction;
  legendPosition?: LegendPosition;
  legendSummary?: LegendSummaryMode;
  /** How a legend click behaves (focus-vs-toggle). Defaults to `"highlight"`. */
  legendInteraction?: LegendInteraction;
  /**
   * Cap the number of series drawn by default (top-N by magnitude); the rest
   * start hidden but remain toggleable from the legend. Only meaningful with
   * `legendInteraction="toggle"`. Undefined = draw every series. (LFE-10549)
   */
  maxVisibleSeries?: number;
  /**
   * Recharts sync group for chart types that still use Recharts. Design-system
   * charts use `sync` to share their active key instead. (LFE-10549)
   */
  syncId?: string;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
    /** Commits a drag on a time-series plot. Charts without it do not select. */
    onTimeRangeSelect?: (range: { from: Date; to: Date }) => void;
    /** In-progress window shared by every chart that receives this object. */
    timeRangeSync?: {
      getSelection: () => { from: Date; to: Date } | null;
      subscribe: (listener: () => void) => () => void;
      onSelectionChange: (selection: { from: Date; to: Date } | null) => void;
    };
  };
  showValueLabels?: boolean;
  showDataPointDots?: boolean;
  thresholds?: ChartThreshold[];
  /** See {@link MissingBucketValue}. Defaults to `"gap"`. */
  missingValue?: MissingBucketPolicy;
  /**
   * Whether a line/area bridges `null` cells instead of breaking. Defaults to
   * `false`: drawing across a no-data bucket fabricates values that were never
   * measured. Opt in only when the series semantically continues across the
   * gap. (LFE-10694, manifesto V2)
   */
  connectNulls?: boolean;
  /**
   * Hide the x-axis tick labels on a categorical (entity-name) axis, keeping the
   * full name in the hover tooltip. Off by default. Opt in for the experiments /
   * dataset-compare charts, whose long entity names clutter the axis with little
   * value. Forwarded to `prepareTimeAxis` as `hideCategoryTickLabels`, so it only
   * affects a categorical axis — a temporal axis keeps its timestamp labels.
   */
  hideXAxisLabels?: boolean;
  /** Time labels read in UTC instead of the browser's time zone. Consumed by BAR_TIME_SERIES. */
  utcLabels?: boolean;
  /** compactYAxis shrinks the y-axis gutter to fit short tick labels. Consumed by LINE_TIME_SERIES. */
  compactYAxis?: boolean;
  /** yBounds keeps the value axis inside these limits, so the padding around a flat series stops at them. Consumed by LINE_TIME_SERIES. */
  yBounds?: { min?: number; max?: number };
  /**
   * Bar charts call this instead of copying the label. Line, area, pie, and
   * histogram ignore it.
   */
  onBarSelect?: (selection: WidgetBarSelection) => void;
  /** Bars this rejects keep copy-on-click even when `onBarSelect` is set. */
  onBarCanSelect?: (selection: WidgetBarSelection) => boolean;
  /**
   * Give each bar of a categorical (entity) axis its own palette colour, plus a
   * legend below the plot that names it. Off by default: a dashboard bar chart
   * shows its categories on the axis and needs neither. Opt in where the axis
   * bars are entities rather than buckets — the experiments strip, one bar
   * per run. Colours and the optional legend both come from
   * `prepareCategoryBars`, which also decides when there are too many bars for
   * the bounded palette to identify any of them.
   */
  colorBarsByCategory?: boolean;
  /**
   * Measure the bars from zero instead of from a fitted domain. A bar
   * encodes its value as a length, so this is what makes two bars comparable at
   * all — on a fitted domain 0.80/0.87/1.00 draw as short/medium/full.
   *
   * Off by default only because it is a visible change to the bar charts that
   * already ship without it (the score-analytics dashboard widget), which are
   * out of scope here. Every vertical bar chart ought to have it.
   */
  zeroBaseline?: boolean;
  /** A second metric drawn as a line over a bar time series, on the same value axis; `color` defaults to the second series colour. Consumed by BAR_TIME_SERIES. */
  line?: { label: string; color?: string; data: DataPoint[] };
}
