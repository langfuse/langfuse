import { type ComponentProps, useMemo } from "react";

import { type StackedBarChart } from "@/src/components/design-system/charts/StackedBarChart/StackedBarChart";
import type { LineChartLegend } from "@/src/components/design-system/charts/LineChart/LineChart";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";
import {
  formatMetric,
  getUniqueDimensions,
  groupDataByTimeDimension,
  toFullMetricString,
} from "@/src/features/widgets/chart-library/utils";
import {
  parseChartTimestamp,
  prepareTimeAxis,
} from "@/src/features/widgets/chart-library/prepareTimeAxis";
import { prepareDenseSeries } from "@/src/features/widgets/chart-library/prepareDenseSeries";
import { prepareVisibleSeries } from "@/src/features/widgets/chart-library/prepareVisibleSeries";
import {
  seriesColor,
  seriesFillColor,
} from "@/src/features/widgets/chart-library/seriesColors";
import { getPlainTextFromReactNode } from "@/src/utils/react-node-plain-text.pure";

/** A bucket's instant, so differently formatted timestamps match; the raw value when it is not a timestamp. */
const bucketId = (time: string | undefined) =>
  String(parseChartTimestamp(time)?.getTime() ?? time);

export function useVerticalBarChartTimeSeries({
  data,
  config,
  line,
  metricFormatter = formatMetric,
  legendPosition = "auto",
  legendSummary = "none",
  legendInteraction = "highlight",
  maxVisibleSeries,
  sync,
  missingValue = "gap",
  hideXAxisLabels = false,
  utcLabels = false,
  onBarSelect,
  onBarCanSelect,
}: ChartProps) {
  const dimensions = useMemo(() => getUniqueDimensions(data), [data]);
  const groupedData = useMemo(
    () =>
      prepareDenseSeries(
        groupDataByTimeDimension(data),
        dimensions,
        missingValue,
      ),
    [data, dimensions, missingValue],
  );
  const visibleSeries = useMemo(
    () => prepareVisibleSeries(data, dimensions),
    [data, dimensions],
  );
  const timeAxis = useMemo(
    () =>
      prepareTimeAxis(
        groupedData.map((datum) => datum.time_dimension),
        undefined,
        {
          hideCategoryTickLabels: hideXAxisLabels,
          utcLabels,
        },
      ),
    [groupedData, hideXAxisLabels, utcLabels],
  );
  const formatValue = useMemo(
    () => (value: number) =>
      toFullMetricString(metricFormatter(value, { style: "compact" })),
    [metricFormatter],
  );
  const chartData = useMemo(
    () =>
      groupedData.map((datum) => ({
        key: String(datum.time_dimension ?? ""),
        values: Object.fromEntries(
          visibleSeries.visible.map((dimension) => [
            dimension,
            typeof datum[dimension] === "number" ? datum[dimension] : null,
          ]),
        ),
      })),
    [groupedData, visibleSeries],
  );
  const chartSeries = useMemo(
    () =>
      visibleSeries.visible.map((dimension, index) => ({
        id: dimension,
        label:
          getPlainTextFromReactNode(config?.[dimension]?.label ?? dimension) ??
          dimension,
        color: config?.[dimension]?.color || seriesFillColor(index),
      })),
    [visibleSeries, config],
  );
  const chartLine = useMemo(() => {
    if (!line) return undefined;
    const points = new Map<string, number | null>();
    for (const point of line.data) {
      // A bucket marker (no metric, no dimension) is not a line point.
      if (point.metric === null && !point.dimension) continue;
      points.set(
        bucketId(point.time_dimension),
        typeof point.metric === "number" ? point.metric : null,
      );
    }
    const missing = missingValue === "zero" ? 0 : null;
    return {
      label: line.label,
      color: line.color ?? seriesColor(1),
      values: Object.fromEntries(
        chartData.map(({ key }) => {
          const point = points.get(bucketId(key));
          return [key, point === undefined ? missing : point];
        }),
      ),
    };
  }, [line, chartData, missingValue]);
  const chartLegend = useMemo<LineChartLegend>(() => {
    if (legendPosition === "none") return { visibility: "hidden" };
    if (legendInteraction === "toggle") {
      return {
        visibility: legendPosition === "auto" ? "auto" : "visible",
        interaction: "toggle",
        summary: legendSummary,
        maxVisibleSeries,
      };
    }
    return {
      visibility: legendPosition === "auto" ? "auto" : "visible",
      interaction: "highlight",
      summary: legendSummary,
    };
  }, [legendPosition, legendInteraction, legendSummary, maxVisibleSeries]);

  const chartProps = {
    data: chartData,
    series: chartSeries,
    legend: chartLegend,
    ...(chartLine && { line: chartLine }),
    valueFormatter: formatValue,
    tickFormatter: (key) => timeAxis.formatTick(key),
    categoryXAxisLabels: timeAxis.mode === "category",
    tooltipFormatter: (key) => timeAxis.formatTooltip(key),
    hideXAxisLabels: hideXAxisLabels && timeAxis.mode === "category",
    sync: sync
      ? {
          activeKey: chartData.find(
            (_, index) =>
              String(
                parseChartTimestamp(
                  groupedData[index]?.time_dimension,
                )?.getTime() ?? groupedData[index]?.time_dimension,
              ) === sync.activeKey,
          )?.key,
          onActiveKeyChange: (key) =>
            sync.onActiveKeyChange(
              key === undefined
                ? undefined
                : String(parseChartTimestamp(key)?.getTime() ?? key),
            ),
        }
      : undefined,
    onTimeRangeSelect: sync?.onTimeRangeSelect,
    timeRangeSync: sync?.timeRangeSync,
    ...(onBarSelect
      ? {
          onSelect: ({ key, seriesId }: { key: string; seriesId: string }) =>
            onBarSelect({ time: key, seriesId }),
          ...(onBarCanSelect
            ? {
                canSelect: ({
                  key,
                  seriesId,
                }: {
                  key: string;
                  seriesId: string;
                }) => onBarCanSelect({ time: key, seriesId }),
              }
            : {}),
        }
      : {}),
  } satisfies ComponentProps<typeof StackedBarChart>;
  return {
    visualization: {
      type: "stacked-bar" as const,
      ...chartProps,
      seriesOverflow: {
        visibleCount: visibleSeries.visible.length,
        totalCount: visibleSeries.total,
      },
    },
  };
}
