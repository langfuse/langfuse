import { useMemo } from "react";
import {
  type DashboardWidgetChartType,
  type OrderByState,
} from "@langfuse/shared";
import {
  type ChartProps,
  type FormatMetricOptions,
} from "../chart-library/chart-props";
import { type WidgetChartConfig } from "../utils";
import { formatMetric, parseMetricUnit } from "../chart-library/utils";
import { useLineChartTimeSeries } from "../chart-library/useLineChartTimeSeries";
import { useAreaChartTimeSeries } from "../chart-library/useAreaChartTimeSeries";
import { useVerticalBarChartTimeSeries } from "../chart-library/useVerticalBarChartTimeSeries";
import { useTopListChart } from "../chart-library/useTopListChart";
import { useVerticalBarChart } from "../chart-library/useVerticalBarChart";
import { usePieChart } from "../chart-library/usePieChart";
import { useHistogramChart } from "../chart-library/useHistogramChart";
import { usePivotTable } from "../chart-library/usePivotTable";
import {
  useLargeDatasetGuard,
  LARGE_DATASET_CONFIRMATION,
} from "../chart-library/useLargeDatasetGuard";
import { prepareBigNumber } from "../chart-library/prepareBigNumber";

const EMPTY_DATA: ChartProps["data"] = [];

export function usePreparedWidgetChart({
  chartType,
  yScale = "linear",
  data,
  chartConfig,
  active: requestedActive,
  overrideWarning = false,
  rowLimit = 100,
  label,
  unit,
  config,
  sortState,
  onSortChange,
  ...chart
}: ChartProps & {
  chartType?: DashboardWidgetChartType;
  yScale?: "linear" | "symlog";
  chartConfig?: WidgetChartConfig & {
    dimensions?: string[];
    metrics?: string[];
    units?: (string | undefined)[];
    unit?: string;
  };
  active: boolean;
  overrideWarning?: boolean;
  rowLimit?: number;
  label?: string;
  unit?: FormatMetricOptions["unit"];
  sortState?: OrderByState | null;
  onSortChange?: (sortState: OrderByState | null) => void;
}) {
  const { shouldWarn, proceed } = useLargeDatasetGuard(
    data.length,
    overrideWarning,
  );
  const active = requestedActive && !shouldWarn;
  const resolvedConfig = useMemo(() => {
    const source = config ?? (label ? { metric: { label } } : undefined);
    if (!source) return undefined;
    return Object.fromEntries(
      Object.entries(source).map(([key, value]) => {
        if (value.theme || value.color) return [key, value];
        return [
          key,
          {
            ...value,
            theme: {
              light: "hsl(var(--chart-1))",
              dark: "hsl(var(--chart-1))",
            },
          },
        ];
      }),
    ) as NonNullable<ChartProps["config"]>;
  }, [config, label]);
  const resolvedUnit = unit ?? parseMetricUnit(chartConfig?.unit);
  const metricFormatter = useMemo(
    () =>
      chart.metricFormatter ??
      ((value: number, options: FormatMetricOptions) =>
        formatMetric(value, { ...options, unit: resolvedUnit })),
    [chart.metricFormatter, resolvedUnit],
  );
  const common = { ...chart, config: resolvedConfig, metricFormatter };
  const preparedCharts = {
    LINE_TIME_SERIES: useLineChartTimeSeries({
      ...common,
      data: active && chartType === "LINE_TIME_SERIES" ? data : EMPTY_DATA,
      showDataPointDots: chartConfig?.show_data_point_dots ?? false,
      // Dashboard cards size the y-axis gutter to their tick labels.
      compactYAxis: chart.compactYAxis ?? true,
    }),
    AREA_TIME_SERIES: useAreaChartTimeSeries({
      ...common,
      data: active && chartType === "AREA_TIME_SERIES" ? data : EMPTY_DATA,
    }),
    BAR_TIME_SERIES: useVerticalBarChartTimeSeries({
      ...common,
      data: active && chartType === "BAR_TIME_SERIES" ? data : EMPTY_DATA,
    }),
    HORIZONTAL_BAR: useTopListChart({
      ...common,
      data:
        active && chartType === "HORIZONTAL_BAR"
          ? data.slice(0, rowLimit)
          : EMPTY_DATA,
    }),
    VERTICAL_BAR: useVerticalBarChart({
      ...common,
      data:
        active && chartType === "VERTICAL_BAR"
          ? data.slice(0, rowLimit)
          : EMPTY_DATA,
    }),
    PIE: usePieChart({
      metricFormatter,
      data:
        active && chartType === "PIE" ? data.slice(0, rowLimit) : EMPTY_DATA,
    }),
    HISTOGRAM: useHistogramChart({
      ...common,
      data: active && chartType === "HISTOGRAM" ? data : EMPTY_DATA,
    }),
    PIVOT_TABLE: usePivotTable({
      data: active && chartType === "PIVOT_TABLE" ? data : EMPTY_DATA,
      config: {
        dimensions: chartConfig?.dimensions ?? [],
        metrics: chartConfig?.metrics ?? ["metric"],
        units: chartConfig?.units?.map(parseMetricUnit),
        rowLimit: chartConfig?.row_limit ?? rowLimit,
        defaultSort: chartConfig?.defaultSort,
      },
      sortState,
      onSortChange:
        active && chartType === "PIVOT_TABLE" ? onSortChange : undefined,
    }),
    NUMBER: (() => {
      if (chartType !== "NUMBER") {
        return {
          visualization: {
            type: "number" as const,
            value: 0,
            valueFormatter: metricFormatter,
          },
        };
      }
      const presentation = prepareBigNumber(data, chartConfig?.thresholds);
      if (!presentation) return { visualization: { type: "empty" as const } };
      return {
        visualization: {
          type: "number" as const,
          value: presentation.value,
          valueFormatter: metricFormatter,
          ...(presentation.status
            ? {
                tone: presentation.status.color,
                statusLabel: presentation.status.label,
              }
            : {}),
        },
      };
    })(),
  };
  const prepared = preparedCharts[chartType ?? "NUMBER"];
  const { visualization } = prepared;
  const isPreparedEmpty =
    (visualization.type === "table" && visualization.rows.length === 0) ||
    (visualization.type === "histogram" && visualization.data.length === 0);
  const supportsYScale =
    visualization.type === "line" ||
    visualization.type === "area" ||
    visualization.type === "stacked-bar" ||
    visualization.type === "bar";
  const visualizationWithScale = supportsYScale
    ? { ...visualization, yScale }
    : visualization;
  return {
    ...prepared,
    visualization: isPreparedEmpty
      ? { type: "empty" as const }
      : visualizationWithScale,
    confirmation: shouldWarn
      ? { ...LARGE_DATASET_CONFIRMATION, onConfirm: proceed }
      : undefined,
  };
}
