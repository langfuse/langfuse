import { prepareMultiQueryTimeSeriesData } from "./multiQueryTimeSeries";
import { SeriesLegend } from "./SeriesLegend";
import {
  chartUnitGroup,
  multiQueryFormatter,
  multiQuerySeriesLegend,
  prepareMultiQueryUnitVisualization,
} from "./multiQueryPresentation";
import { useMemo, useRef, useState } from "react";
import { cn } from "@/src/utils/tailwind";
import { groupedMetricTable } from "./multiQueryTable";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { PaginationBar } from "@/src/components/design-system/PaginationBar/PaginationBar";
import {
  VisualizationFrame,
  type Visualization,
} from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { usePreparedWidgetChart } from "@/src/features/widgets/components/usePreparedWidgetChart";
import { isTimeSeriesChart } from "@/src/features/widgets/chart-library/utils";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { type useMultiQueryWidget } from "./useMultiQueryWidget";
import { isFormulaSeriesId } from "./multiQueryFormulas";
import {
  type MultiQueryLoadingProgress,
  type MultiQuerySeries,
  type MultiQueryValue,
} from "./multiQueryModel";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";

const unitLabel = (unit: string | undefined) =>
  ({
    percent: "Percent",
    USD: "US dollars",
    milliseconds: "Duration",
    integer: "Count",
    tokens: "Tokens",
    "tokens/s": "Tokens per second",
    observations: "Observations",
    traces: "Traces",
    scores: "Score records",
  })[unit ?? ""] ??
  unit ??
  "Value";
type MultiQueryRuntime = Pick<
  ReturnType<typeof useMultiQueryWidget>,
  | "hiddenSeries"
  | "toggleSeries"
  | "result"
  | "isV4"
  | "validationError"
  | "hasVisibleMetrics"
  | "plan"
> & {
  /** Absent where the result cannot be fetched again: errors offer no retry. */
  refresh?: () => void;
  /** Absent for a saved result that is not streaming. */
  loadingProgress?: MultiQueryLoadingProgress;
};

export function MultiQueryResultView({
  config,
  runtime,
  sync,
  asTable = false,
  yScale,
  onBarSelect,
  barCanSelect,
}: {
  config: MultiQueryTab;
  runtime: MultiQueryRuntime;
  sync?: ChartProps["sync"];
  asTable?: boolean;
  yScale?: "linear" | "symlog";
  onBarSelect?: (row: MultiQueryValue) => void;
  barCanSelect?: (row: MultiQueryValue) => boolean;
}) {
  const hidden = runtime.hiddenSeries;
  const [page, setPage] = useState({ pageIndex: 0, pageSize: 50 });
  const settledChartRef = useRef<{
    series: MultiQuerySeries[];
    values: MultiQueryValue[];
    bucketTimes: string[];
  } | null>(null);
  const capture = usePostHogClientCapture();
  const result = runtime.result;
  const showTable = asTable || config.display.chartType === "PIVOT_TABLE";
  const canToggle =
    multiQuerySeriesLegend(config.display.chartType, result.series.length) &&
    !showTable &&
    config.display.chartType !== "NUMBER" &&
    config.display.chartType !== "HISTOGRAM" &&
    result.series.length > 0;
  const visibleSeries = canToggle
    ? result.series.filter((item) => !hidden.has(item.id))
    : result.series;
  const visibleValues = canToggle
    ? result.values.filter((row) => !hidden.has(row.seriesId))
    : result.values;
  const groups = new Set(
    visibleSeries.map((item) => chartUnitGroup(item.unit)),
  );
  const heldChart =
    result.pending && result.values.length === 0
      ? settledChartRef.current
      : null;
  const tableValues = heldChart?.values ?? result.values;
  const groupedTable = useMemo(
    () =>
      showTable
        ? groupedMetricTable(
            tableValues,
            config.display.hideUnattributedRows,
            result.status === "complete"
              ? {
                  queries: config.queries,
                  rowLimit: config.display.rowLimit ?? 100,
                }
              : undefined,
          )
        : undefined,
    [
      showTable,
      tableValues,
      result.status,
      config.display.hideUnattributedRows,
      config.display.rowLimit,
      config.queries,
    ],
  );
  const detailedValues =
    showTable && !groupedTable && config.display.hideUnattributedRows
      ? tableValues.filter(
          (row) => !Object.values(row.dimensions).includes(null),
        )
      : tableValues;
  const tableCount = groupedTable?.rows.length ?? detailedValues.length;
  const pageIndex = Math.min(
    page.pageIndex,
    Math.max(0, Math.ceil(tableCount / page.pageSize) - 1),
  );
  const captureView = (action: string) =>
    capture("dashboard:block_interaction", {
      blockKind: "multiQuery",
      action,
      isV4: runtime.isV4,
    });
  const data: Visualization = {
    type: "table",
    columns: [
      { id: "time", label: "Time" },
      { id: "series", label: "Query" },
      { id: "metric", label: "Metric" },
      { id: "group", label: "Breakdown" },
      { id: "value", label: "Value", align: "right" },
      { id: "unit", label: "Unit" },
      { id: "evaluations", label: "Evaluations", align: "right" },
    ],
    rows: detailedValues
      .slice(pageIndex * page.pageSize, (pageIndex + 1) * page.pageSize)
      .map((row, index) => ({
        id: `${row.seriesId}:${index}`,
        cells: [
          {
            columnId: "time",
            value: row.time ? new Date(row.time).toLocaleString() : "—",
          },
          { columnId: "series", value: row.queryLabel },
          { columnId: "metric", value: row.metricLabel },
          {
            columnId: "group",
            value:
              row.bin ??
              (Object.values(row.dimensions)
                .map((value) => value ?? "Unknown")
                .join(" · ") ||
                "—"),
          },
          {
            columnId: "value",
            value: row.value === null ? "null" : String(row.value),
          },
          { columnId: "unit", value: unitLabel(row.unit) },
          { columnId: "evaluations", value: row.evaluationCount ?? "—" },
        ],
      })),
  };
  const failure =
    runtime.validationError ??
    (result.status === "error"
      ? result.failures
          .map((failure) => `${failure.label}: ${failure.message}`)
          .join(". ")
      : null);
  if (!result.pending && !failure && result.values.length > 0) {
    settledChartRef.current = {
      series: visibleSeries,
      values: visibleValues,
      bucketTimes: result.bucketTimes,
    };
  } else if (!result.pending && !failure) {
    settledChartRef.current = null;
  }
  const content: Visualization | undefined = (() => {
    if (failure)
      return { type: "error", message: failure, onRetry: runtime.refresh };
    if (result.pending && result.values.length === 0) {
      if (!heldChart)
        return {
          type: "loading",
          progress: runtime.loadingProgress ?? { type: "spinner" },
        };
      // A table keeps its rows. Only a chart falls through to the unit chart.
      if (!showTable) return undefined;
    }
    if (!runtime.hasVisibleMetrics)
      return {
        type: "empty",
        message: "No query selected for display",
        description: "Show a query or a formula in the chart editor.",
      };
    if (showTable) {
      if (!tableCount) return { type: "empty", message: "No matching rows" };
      return groupedTable
        ? {
            type: "table",
            columns: groupedTable.columns,
            rows: groupedTable.rows.slice(
              pageIndex * page.pageSize,
              (pageIndex + 1) * page.pageSize,
            ),
          }
        : data;
    }
    if (result.values.length === 0) return { type: "empty" };
    if (visibleSeries.length === 0 && result.series.length > 0)
      return {
        type: "empty",
        message: "All series hidden",
        description: "Select a series in the legend to show it.",
      };
    if (groups.size > 1)
      return {
        type: "empty",
        message: "These queries use different units",
        description:
          "Use separate widgets for these units, or choose a table to see the values together.",
      };
    if (!visibleValues.some((row) => row.value !== null))
      return {
        type: "empty",
        message: "No measured value",
        description: "Try a different time range or check the query filters.",
      };
    if (
      config.display.chartType === "NUMBER" &&
      (visibleSeries.length !== 1 || visibleValues.length !== 1)
    )
      return {
        type: "empty",
        message: "A big number needs one ungrouped metric",
        description:
          "Plot a single metric without a breakdown, or choose a table.",
      };
    if (
      config.display.chartType === "HISTOGRAM" &&
      (visibleSeries.length !== 1 ||
        visibleSeries.some((series) => series.aggregation !== "histogram"))
    )
      return {
        type: "empty",
        message: "Choose one histogram metric",
        description:
          "Use one query with a histogram aggregation and no grouping.",
      };
    return undefined;
  })();
  return (
    <div
      className={cn(
        "ph-no-capture flex min-h-0 flex-1 flex-col pb-4",
        result.pending &&
          (heldChart !== null || result.values.length > 0) &&
          "opacity-60",
      )}
      aria-busy={
        result.pending && (heldChart !== null || result.values.length > 0)
      }
      aria-label={config.label}
    >
      {result.failures.length > 0 && result.status !== "error" ? (
        <div
          role="alert"
          className="bg-light-yellow shrink-0 px-4 py-2 text-xs"
        >
          <p className="font-bold">
            Partial result · {result.failures.length} series failed
          </p>
          {result.failures.map((failure) => (
            <p key={failure.id}>
              {failure.label}: {failure.message}
            </p>
          ))}
        </div>
      ) : null}
      {result.pending && result.values.length > 0 ? (
        <p
          role="status"
          className="text-muted-foreground shrink-0 px-4 py-1 text-xs"
        >
          Loading the remaining queries…
        </p>
      ) : null}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden px-4",
          // Digits sit low in their line box: the shift centres them by eye.
          config.display.chartType === "NUMBER" && "-translate-y-2.5",
        )}
      >
        {content ? (
          <VisualizationFrame content={content} />
        ) : (
          <MultiQueryUnitChart
            config={config}
            unit={(heldChart?.series ?? visibleSeries)[0]?.unit}
            series={heldChart?.series ?? visibleSeries}
            values={heldChart?.values ?? visibleValues}
            bucketTimes={heldChart?.bucketTimes ?? result.bucketTimes}
            sync={sync}
            yScale={yScale}
            onBarSelect={onBarSelect}
            barCanSelect={barCanSelect}
          />
        )}
      </div>
      {canToggle && (
        <div className="shrink-0 px-4 pt-4">
          <SeriesLegend
            series={result.series}
            hidden={hidden}
            onToggle={(id) => {
              runtime.toggleSeries(id);
              captureView("multi_query_legend_toggled");
            }}
          />
        </div>
      )}
      {showTable && tableCount > page.pageSize ? (
        <div className="shrink-0 px-4 pt-4">
          <PaginationBar
            mode="offset"
            totalCount={tableCount}
            state={{ ...page, pageIndex }}
            onChange={setPage}
            pageSizeOptions={[25, 50, 100]}
          />
        </div>
      ) : null}
    </div>
  );
}

function MultiQueryUnitChart({
  config,
  unit,
  series,
  values,
  bucketTimes,
  sync,
  yScale,
  onBarSelect,
  barCanSelect,
}: {
  config: MultiQueryTab;
  unit: string | undefined;
  series: MultiQuerySeries[];
  values: MultiQueryValue[];
  bucketTimes: string[];
  sync?: ChartProps["sync"];
  yScale?: "linear" | "symlog";
  onBarSelect?: (row: MultiQueryValue) => void;
  barCanSelect?: (row: MultiQueryValue) => boolean;
}) {
  const ids = new Set(series.map((series) => series.id));
  const rows = values.filter((row) => ids.has(row.seriesId));
  const timeSeries = isTimeSeriesChart(config.display.chartType);
  const chartData = prepareMultiQueryTimeSeriesData(
    series,
    values,
    timeSeries ? bucketTimes : [],
  );
  const { data } = chartData;
  const colors = Object.fromEntries(
    series.map((series) => [
      series.id,
      { label: series.label, color: series.color },
    ]),
  );
  const prepared = usePreparedWidgetChart({
    sync,
    chartType: config.display.chartType,
    yScale,
    active:
      config.display.chartType !== "HISTOGRAM" &&
      config.display.chartType !== "NUMBER",
    data,
    config: colors,
    metricFormatter: multiQueryFormatter(
      unit,
      // One formatter serves the whole chart, so a query plotted beside a formula keeps its precision.
      series.every((item) => isFormulaSeriesId(item.id)),
    ),
    missingValue: chartData.missingValue,
    legendPosition: "none",
    zeroBaseline: true,
    colorBarsByCategory: true,
    showValueLabels: config.display.showValueLabels,
    rowLimit: data.length,
  });
  const content = prepareMultiQueryUnitVisualization(
    config,
    series,
    rows,
    prepared,
    onBarSelect,
    barCanSelect,
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <VisualizationFrame content={content} />
    </div>
  );
}
