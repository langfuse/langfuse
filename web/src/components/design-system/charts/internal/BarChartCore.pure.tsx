"use client";

import { useId, useMemo, useRef, useState } from "react";
import { scaleLinear } from "d3-scale";

import { BarChartLineOverlay } from "@/src/components/design-system/charts/internal/BarChartLineOverlay.pure";
import { ChartContainer } from "@/src/components/design-system/charts/internal/ChartContainer.pure";
import {
  BAR_RADIUS,
  CHART_TRANSITION_DURATION,
  INACTIVE_CHART_COLOR_STRENGTH,
} from "@/src/components/design-system/charts/constants.pure";
import { CartesianChart } from "@/src/components/design-system/charts/internal/CartesianChart.pure";
import { CartesianLayout } from "@/src/components/design-system/charts/internal/CartesianLayout.pure";
import { measureYTickLabelWidth } from "@/src/components/design-system/charts/internal/fns/measureYTickLabelWidth.pure";
import { createLogYAxis } from "@/src/components/design-system/charts/internal/fns/createLogYAxis.pure";
import { symlogSingleBarAxis } from "@/src/components/design-system/charts/internal/fns/symlogSingleBarAxis.pure";
import {
  ChartLegend,
  type ChartLegendItem,
} from "@/src/components/design-system/charts/internal/ChartLegend.pure";
import { ChartTooltip } from "@/src/components/design-system/charts/internal/ChartTooltip/ChartTooltip.pure";
import { createBarBandScale } from "@/src/components/design-system/charts/internal/fns/createBarBandScale.pure";
import { timeExtentForKeys } from "@/src/components/design-system/charts/internal/timeRangeSelectionMath.pure";
import { TimeRangeSelectionBand } from "@/src/components/design-system/charts/internal/TimeRangeSelectionBand.pure";
import { TimeRangeSelectionTarget } from "@/src/components/design-system/charts/internal/TimeRangeSelectionTarget.pure";
import {
  timeRangeSelectionPointerStyle,
  useChartTimeRangeSelect,
  type ChartTimeRangeSync,
} from "@/src/components/design-system/charts/internal/useChartTimeRangeSelect.pure";
import { shouldHideXAxisLabels } from "@/src/components/design-system/charts/internal/fns/shouldHideXAxisLabels.pure";
import type { LineChartLegend } from "@/src/components/design-system/charts/LineChart/LineChart";

export type BarChartDatum = {
  label: string;
  value: number | null;
  color?: string;
};

export type SingleBarChartCoreProps = {
  layout: "single";
  data: BarChartDatum[];
  valueFormatter?: (value: number) => string;
  color?: string;
  hideXAxisLabels?: boolean;
  zeroBaseline?: boolean;
  /** `"linear"` is the ordinary axis. `"symlog"` compresses wide ranges. */
  yScale?: "linear" | "symlog";
  ariaLabel?: string;
  legend?: { items: ChartLegendItem[] };
  tooltipHeading?: (label: string) => string;
  tooltipValueLabel?: string;
  /** Opens the records behind the bar at this index. Absent bars keep copy-on-click. */
  onSelect?: (index: number) => void;
  /** Bars this rejects keep copy-on-click even when `onSelect` is set. */
  canSelect?: (index: number) => boolean;
  barSpacing: "default" | "histogram";
};

export type MultiSeriesBarChartCoreProps = {
  data: { key: string; values: Record<string, number | null> }[];
  series: { id: string; label: string; color: string }[];
  valueFormatter?: (value: number) => string;
  /** `"linear"` is the ordinary axis. `"symlog"` compresses wide ranges. */
  yScale?: "linear" | "symlog";
  tickFormatter?: (value: string) => string;
  categoryXAxisLabels?: boolean;
  tooltipFormatter?: (value: string) => string;
  hideXAxisLabels?: boolean;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
  legend?: LineChartLegend;
  /**
   * Commits a horizontal drag when every key is a time. Categorical keys
   * ignore it.
   */
  onTimeRangeSelect?: (range: { from: Date; to: Date }) => void;
  /** Opens the records behind one segment. A drag-to-zoom still wins over the click. */
  onSelect?: (selection: { key: string; seriesId: string }) => void;
  /** Segments this rejects keep their ordinary click. */
  canSelect?: (selection: { key: string; seriesId: string }) => boolean;
  /** In-progress window shared by charts that receive the same object. */
  timeRangeSync?: ChartTimeRangeSync;
  /** A line drawn over the bars on the same value axis, one value per data key. */
  line?: {
    label: string;
    color: string;
    values: Record<string, number | null>;
  };
  layout: "stacked" | "grouped";
};

/** Tooltip and legend id of the overlay line; never a series id. */
const LINE_ID = "__line";

export function BarChartCore(
  props: SingleBarChartCoreProps | MultiSeriesBarChartCoreProps,
) {
  if (props.layout === "single") {
    return <SingleBarChart {...props} />;
  }
  return <MultiSeriesBarChart {...props} />;
}

/** Bar outline with only the corners away from the baseline rounded. */
function barPath({
  left,
  top,
  width,
  height,
  radius,
  roundTop,
}: {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
  roundTop: boolean;
}) {
  const r = Math.min(radius, width / 2, height / 2);
  const right = left + width;
  const bottom = top + height;
  return roundTop
    ? `M ${left} ${bottom} V ${top + r} Q ${left} ${top} ${left + r} ${top} H ${right - r} Q ${right} ${top} ${right} ${top + r} V ${bottom} Z`
    : `M ${left} ${top} V ${bottom - r} Q ${left} ${bottom} ${left + r} ${bottom} H ${right - r} Q ${right} ${bottom} ${right} ${bottom - r} V ${top} Z`;
}

// Shared chart mechanics for categorical bars and histogram bins; the public
// components fix spacing to match their respective data semantics.
function SingleBarChart({
  data,
  valueFormatter = (value) => value.toLocaleString(),
  color = "hsl(var(--chart-fill-1))",
  hideXAxisLabels = false,
  zeroBaseline = true,
  yScale: yScaleMode = "linear",
  ariaLabel = "Bar chart",
  legend,
  tooltipHeading,
  tooltipValueLabel,
  onSelect,
  canSelect,
  barSpacing,
}: SingleBarChartCoreProps) {
  const firstColor = data[0]?.color ?? color;
  const hasDistinctColors = data.some(
    (datum) => (datum.color ?? color) !== firstColor,
  );

  return (
    <div className="flex size-full min-w-0 flex-col">
      <div className="min-h-0 flex-1">
        <ChartContainer>
          {({ width, height }) => (
            <CartesianLayout
              measureYTickLabel={measureYTickLabelWidth}
              width={width}
              height={height}
              showXAxisLabels={!hideXAxisLabels}
            >
              {({ measuredPlot, maxYTicks, plotForTicks }) => {
                const values = data.flatMap((datum) =>
                  typeof datum.value === "number" &&
                  Number.isFinite(datum.value)
                    ? [datum.value]
                    : [],
                );
                const min = values.length > 0 ? Math.min(...values) : 0;
                const max = values.length > 0 ? Math.max(...values) : 1;
                const domainMin = zeroBaseline ? Math.min(0, min) : min;
                const domainMax = Math.max(
                  zeroBaseline || min < 0 ? 0 : min,
                  max,
                );
                const domainPadding = Math.max(Math.abs(domainMin) * 0.1, 1);
                let plotHeight = measuredPlot.height;
                const symlog =
                  yScaleMode === "symlog" && barSpacing !== "histogram";
                const logAxis = symlog
                  ? symlogSingleBarAxis(values, maxYTicks)
                  : undefined;
                const yScale = (
                  logAxis?.scale ??
                  scaleLinear()
                    .domain(
                      domainMin === domainMax
                        ? [domainMin - domainPadding, domainMax + domainPadding]
                        : [domainMin, domainMax],
                    )
                    .nice(maxYTicks)
                ).range([measuredPlot.top + plotHeight, measuredPlot.top]);
                const yTicks = logAxis?.ticks ?? yScale.ticks(maxYTicks);
                let plot = plotForTicks(yTicks.map(valueFormatter));
                const leftMargin = plot.left;
                const plotWidth = plot.width;
                const xScale = createBarBandScale(
                  data.length,
                  leftMargin,
                  plotWidth,
                  barSpacing,
                );
                const xTicks = data.map((datum, index) => ({
                  key: String(index),
                  x: (xScale(index) ?? leftMargin) + xScale.bandwidth() / 2,
                  label: datum.label,
                  maxWidth: xScale.bandwidth() - 8,
                }));
                if (
                  !hideXAxisLabels &&
                  (xTicks.length === 0 || shouldHideXAxisLabels(xTicks))
                ) {
                  plot = plotForTicks(yTicks.map(valueFormatter), {
                    showXAxisLabels: false,
                  });
                  plotHeight = plot.height;
                  yScale.range([plot.top + plotHeight, plot.top]);
                }
                let baselineValue = yScale.domain()[0] ?? 0;
                if (logAxis) baselineValue = logAxis.baselineValue;
                else if (zeroBaseline || min < 0) baselineValue = 0;
                const baseline = yScale(baselineValue);

                if (
                  width <= 0 ||
                  height <= 0 ||
                  plotWidth <= 0 ||
                  plotHeight <= 0
                ) {
                  return (
                    <svg width={width} height={height} aria-hidden="true" />
                  );
                }

                if (barSpacing === "histogram" && xScale.bandwidth() < 1) {
                  return (
                    <div className="text-muted-foreground absolute inset-0 flex items-center justify-center p-4 text-center">
                      Insufficient space
                    </div>
                  );
                }

                const histogramInset =
                  barSpacing === "histogram" && xScale.bandwidth() >= 3 ? 1 : 0;

                return (
                  <ChartTooltip>
                    {({ activeIndex, getReferenceProps }) => (
                      <CartesianChart
                        width={width}
                        height={height}
                        ariaLabel={ariaLabel}
                        overflow="hidden"
                        plot={plot}
                        yTicks={yTicks}
                        y={yScale}
                        valueFormatter={valueFormatter}
                        zeroY={min < 0 ? yScale(0) : undefined}
                        activeX={
                          activeIndex === undefined ||
                          barSpacing === "histogram"
                            ? undefined
                            : {
                                key: String(activeIndex),
                                x: xTicks[activeIndex]?.x ?? plot.left,
                                label: data[activeIndex]?.label ?? "",
                              }
                        }
                        xAxis={
                          hideXAxisLabels
                            ? undefined
                            : {
                                ticks: xTicks,
                                showCategoryTicks: true,
                                alignment: "center",
                              }
                        }
                      >
                        {data.map((datum, index) => {
                          const x = xScale(index);
                          if (x === undefined) return null;
                          const barColor = datum.color ?? color;
                          const y =
                            datum.value !== null && Number.isFinite(datum.value)
                              ? yScale(datum.value)
                              : baseline;
                          const barTop = Math.min(y, baseline);
                          const barHeight = Math.abs(y - baseline);
                          const active = activeIndex === index;
                          const colorStrength =
                            activeIndex !== undefined && !active
                              ? INACTIVE_CHART_COLOR_STRENGTH
                              : 100;
                          const fill =
                            colorStrength === 100
                              ? barColor
                              : `color-mix(in srgb, ${barColor} ${colorStrength}%, hsl(var(--background)))`;
                          const previousX = xScale(index - 1);
                          const nextX = xScale(index + 1);
                          const centerX = x + xScale.bandwidth() / 2;
                          const hoverLeft =
                            previousX === undefined
                              ? plot.left
                              : (previousX + xScale.bandwidth() / 2 + centerX) /
                                2;
                          const hoverRight =
                            nextX === undefined
                              ? plot.left + plot.width
                              : (centerX + nextX + xScale.bandwidth() / 2) / 2;
                          const opens =
                            Boolean(onSelect) && (canSelect?.(index) ?? true);
                          const tooltipData = {
                            type: "primary" as const,
                            anchor: {
                              type: "bar" as const,
                              x: centerX,
                              y: barTop,
                            },
                            index,
                            label: tooltipValueLabel ?? datum.label,
                            value: valueFormatter(datum.value ?? 0),
                            heading: tooltipHeading?.(datum.label),
                            color: hasDistinctColors ? barColor : undefined,
                            hint: opens ? "Click to view" : "Click to copy",
                            copyLabel: opens ? undefined : datum.label,
                            onActivate:
                              opens && onSelect
                                ? () => onSelect(index)
                                : undefined,
                          };
                          const { onPointerLeave, ...referenceProps } =
                            getReferenceProps(tooltipData);
                          const barProps = {
                            fill,
                            role: "graphics-symbol" as const,
                            tabIndex: 0,
                            "aria-label": `${datum.label}: ${valueFormatter(datum.value ?? 0)}`,
                            className: opens
                              ? "cursor-pointer outline-hidden transition-[fill] focus-visible:outline-2 focus-visible:outline-offset-2"
                              : "outline-hidden transition-[fill] focus-visible:outline-2 focus-visible:outline-offset-2",
                            style: {
                              transitionDuration: CHART_TRANSITION_DURATION,
                            },
                            ...getReferenceProps(tooltipData),
                            onPointerLeave: undefined,
                          };
                          return (
                            <g key={index} onPointerLeave={onPointerLeave}>
                              {datum.value !== null &&
                              Number.isFinite(datum.value) ? (
                                <>
                                  {barSpacing === "default" ? (
                                    <rect
                                      data-bar-hover-area=""
                                      x={hoverLeft}
                                      y={plot.top}
                                      width={hoverRight - hoverLeft}
                                      height={plot.height}
                                      fill="transparent"
                                      aria-hidden="true"
                                      className={
                                        opens ? "cursor-pointer" : undefined
                                      }
                                      {...referenceProps}
                                    />
                                  ) : null}
                                  {barSpacing === "histogram" ? (
                                    <rect
                                      x={x + histogramInset}
                                      y={barTop}
                                      width={
                                        xScale.bandwidth() - histogramInset * 2
                                      }
                                      height={Math.max(1, barHeight)}
                                      {...barProps}
                                    />
                                  ) : (
                                    <path
                                      d={barPath({
                                        left: x,
                                        top: barTop,
                                        width: xScale.bandwidth(),
                                        height: Math.max(1, barHeight),
                                        radius: BAR_RADIUS,
                                        roundTop: y <= baseline,
                                      })}
                                      {...barProps}
                                    />
                                  )}
                                </>
                              ) : null}
                            </g>
                          );
                        })}
                      </CartesianChart>
                    )}
                  </ChartTooltip>
                );
              }}
            </CartesianLayout>
          )}
        </ChartContainer>
      </div>
      {legend?.items && legend.items.length > 0 ? (
        <ChartLegend items={legend.items} />
      ) : null}
    </div>
  );
}

function MultiSeriesBarChart({
  data,
  series,
  valueFormatter = (value) => value.toLocaleString(),
  yScale: yScaleMode = "linear",
  tickFormatter = (value) => value,
  categoryXAxisLabels = false,
  tooltipFormatter = (value) => value,
  hideXAxisLabels = false,
  sync,
  onTimeRangeSelect,
  onSelect,
  canSelect,
  timeRangeSync,
  legend,
  line,
  layout,
}: MultiSeriesBarChartCoreProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number>();
  const hideTooltipRef = useRef<() => void>(() => {});
  // Set once a press becomes a horizontal zoom, and cleared on the next press.
  // pointerup clears the zoom hook's own flag before click, so this one is
  // what stops that click from also opening the records.
  const barSelectDraggedRef = useRef(false);
  const timeRangeSelection = useChartTimeRangeSelect(
    onTimeRangeSelect,
    timeRangeSync,
    () => {
      barSelectDraggedRef.current = true;
      hideTooltipRef.current();
      setHoveredIndex(undefined);
      sync?.onActiveKeyChange(undefined);
    },
  );
  const clipId = useId();
  const summaries = useMemo(
    () =>
      new Map(
        series.map((item) => {
          const values = data.flatMap((datum) => {
            const value = datum.values[item.id];
            return typeof value === "number" && Number.isFinite(value)
              ? [value]
              : [];
          });
          return [
            item.id,
            values.length > 0
              ? values.reduce((sum, value) => sum + value, 0)
              : null,
          ] as const;
        }),
      ),
    [data, series],
  );
  const initialHidden = new Set<string>();
  if (
    legend?.visibility !== "hidden" &&
    legend?.interaction === "toggle" &&
    legend.maxVisibleSeries !== undefined
  ) {
    const keep = new Set(
      [...series]
        .sort(
          (left, right) =>
            (summaries.get(right.id) ?? -Infinity) -
            (summaries.get(left.id) ?? -Infinity),
        )
        .slice(0, Math.max(0, legend.maxVisibleSeries))
        .map((item) => item.id),
    );
    for (const item of series)
      if (!keep.has(item.id)) initialHidden.add(item.id);
  }
  const seedKey = `${legend?.visibility ?? "hidden"}|${legend?.visibility !== "hidden" ? legend?.interaction : ""}|${legend?.visibility !== "hidden" && legend?.interaction === "toggle" ? (legend.maxVisibleSeries ?? "") : ""}|${JSON.stringify(series.map((item) => item.id).sort())}`;
  const [legendState, setLegendState] = useState({
    seedKey,
    highlightedId: undefined as string | undefined,
    visibilityOverrides: new Map<string, boolean>(),
  });
  const effectiveState =
    legendState.seedKey === seedKey
      ? legendState
      : {
          seedKey,
          highlightedId: undefined,
          visibilityOverrides: new Map<string, boolean>(),
        };
  const { highlightedId, visibilityOverrides } = effectiveState;
  const hiddenIds = new Set(initialHidden);
  for (const [id, hidden] of visibilityOverrides) {
    if (hidden) hiddenIds.add(id);
    else hiddenIds.delete(id);
  }
  const hiddenKey = series
    .map((item) => (hiddenIds.has(item.id) ? "1" : "0"))
    .join("");
  const visibleSeries = useMemo(
    () => series.filter((_, index) => hiddenKey[index] === "0"),
    [series, hiddenKey],
  );
  const showLegend =
    legend?.visibility === "visible" ||
    (legend?.visibility === "auto" &&
      (series.length + (line ? 1 : 0) > 1 || hiddenIds.size > 0));
  const totals = useMemo(
    () =>
      data.map((datum) => {
        let positive = 0;
        let negative = 0;
        for (const item of visibleSeries) {
          const value = datum.values[item.id];
          if (typeof value !== "number" || !Number.isFinite(value)) continue;
          if (value >= 0) positive += value;
          else negative += value;
        }
        return { positive, negative };
      }),
    [data, visibleSeries],
  );
  const individualValues = useMemo(
    () =>
      data.flatMap((datum) =>
        visibleSeries.flatMap((item) => {
          const value = datum.values[item.id];
          return typeof value === "number" && Number.isFinite(value)
            ? [value]
            : [];
        }),
      ),
    [data, visibleSeries],
  );
  const lineValues = useMemo(
    () =>
      data.map((datum) => {
        const value = line?.values[datum.key];
        return typeof value === "number" && Number.isFinite(value)
          ? value
          : null;
      }),
    [data, line],
  );
  const drawnLineValues = lineValues.filter((value) => value !== null);
  const min = Math.min(
    layout === "grouped"
      ? Math.min(0, ...individualValues)
      : Math.min(0, ...totals.map((total) => total.negative)),
    ...drawnLineValues,
  );
  const max = Math.max(
    layout === "grouped"
      ? Math.max(1, ...individualValues)
      : Math.max(1, ...totals.map((total) => total.positive)),
    ...drawnLineValues,
  );

  return (
    <div className="flex size-full min-w-0 flex-col">
      <div className="min-h-0 flex-1">
        <ChartContainer>
          {({ width, height }) => (
            <CartesianLayout
              measureYTickLabel={measureYTickLabelWidth}
              width={width}
              height={height}
              showXAxisLabels={!hideXAxisLabels}
            >
              {({ measuredPlot, maxYTicks, plotForTicks }) => {
                const logAxis =
                  yScaleMode === "symlog"
                    ? createLogYAxis(
                        [
                          ...individualValues,
                          ...drawnLineValues,
                          ...(layout === "stacked"
                            ? totals.flatMap(({ positive, negative }) => [
                                positive,
                                negative,
                              ])
                            : []),
                        ],
                        maxYTicks,
                        { includeZero: true },
                      )
                    : undefined;
                const y = (
                  logAxis?.scale ??
                  scaleLinear().domain([min, max]).nice(maxYTicks)
                ).range([
                  measuredPlot.top + measuredPlot.height,
                  measuredPlot.top,
                ]);
                const yTicks = logAxis?.ticks ?? y.ticks(maxYTicks);
                let plot = plotForTicks(yTicks.map(valueFormatter));
                const x = createBarBandScale(
                  data.length,
                  plot.left,
                  plot.width,
                  "default",
                );
                const syncedIndex = data.findIndex(
                  (datum) => datum.key === sync?.activeKey,
                );
                const activeIndex = hoveredIndex ?? syncedIndex;
                let previousTickRight = -Infinity;
                let previousLabel: string | undefined;
                // Where the current label's run of bars starts, and the run
                // the last tick stands for.
                let runStart = 0;
                let labelledRunStart: number | undefined;
                // Bars that share the first label.
                let firstRunLength: number | undefined;
                const xTicks: {
                  key: string;
                  x: number;
                  label: string;
                  maxWidth?: number;
                  textAnchor?: "end";
                }[] = [];
                data.forEach((datum, index) => {
                  const label = tickFormatter(datum.key);
                  const repeatsLabel = label === previousLabel;
                  previousLabel = label;
                  if (!repeatsLabel) runStart = index;
                  const center = (x(index) ?? plot.left) + x.bandwidth() / 2;
                  if (layout === "grouped") {
                    const maxWidth = Math.max(0, x.bandwidth() - 16);
                    const labelWidth = Math.min(label.length * 7, maxWidth);
                    if (
                      maxWidth < 14 ||
                      center - labelWidth / 2 < previousTickRight + 16 ||
                      center + labelWidth / 2 > width - 8
                    ) {
                      return;
                    }
                    xTicks.push({
                      key: datum.key,
                      x: center,
                      label,
                      maxWidth,
                    });
                    previousTickRight = center + labelWidth / 2;
                    return;
                  }
                  const labelWidth = label.length * 7;
                  if (categoryXAxisLabels) {
                    const right = Math.min(width - 8, center);
                    const left = right - labelWidth;
                    if (left >= 8 && left >= previousTickRight + 16) {
                      xTicks.push({
                        key: datum.key,
                        x: right,
                        label,
                        textAnchor: "end",
                      });
                      previousTickRight = right;
                    }
                    return;
                  }
                  // Bars finer than their label, such as hours under a date,
                  // are labelled once, where the label changes. A last run
                  // whose start had no room is labelled at the last bar.
                  const lastRunNeedsLabel =
                    index === data.length - 1 && labelledRunStart !== runStart;
                  if (repeatsLabel && !lastRunNeedsLabel) return;
                  if (index > 0 && firstRunLength === undefined) {
                    firstRunLength = index;
                  }
                  if (index === data.length - 1) {
                    const right = Math.min(width - 8, center + labelWidth / 2);
                    const left = right - labelWidth;
                    while (xTicks.length > 0 && left < previousTickRight + 16) {
                      xTicks.pop();
                      const previous = xTicks.at(-1);
                      previousTickRight = previous
                        ? previous.x + previous.label.length * 3.5
                        : -Infinity;
                    }
                    if (left >= 8) {
                      xTicks.push({
                        key: datum.key,
                        x: right,
                        label,
                        textAnchor: "end",
                      });
                    }
                    return;
                  }
                  const left = center - labelWidth / 2;
                  if (center + labelWidth / 2 > width - 8) return;
                  if (left < previousTickRight + 16) {
                    // A first label that stands for a cut-off run, one shorter
                    // than the run after it, gives way to that run's label
                    // when the two would crowd.
                    let runEnd = index + 1;
                    while (
                      runEnd < data.length &&
                      tickFormatter(data[runEnd]?.key ?? "") === label
                    ) {
                      runEnd += 1;
                    }
                    const crowdsCutOffFirst =
                      xTicks.length === 1 &&
                      xTicks[0]?.key === data[0]?.key &&
                      index === firstRunLength &&
                      firstRunLength < runEnd - index;
                    if (!crowdsCutOffFirst) return;
                    xTicks.pop();
                  }
                  previousTickRight = center + labelWidth / 2;
                  labelledRunStart = runStart;
                  xTicks.push({ key: datum.key, x: center, label });
                });
                if (!hideXAxisLabels && xTicks.length === 0) {
                  plot = plotForTicks(yTicks.map(valueFormatter), {
                    showXAxisLabels: false,
                  });
                  y.range([plot.top + plot.height, plot.top]);
                }

                const timeExtent = timeExtentForKeys(
                  data.map((datum) => datum.key),
                  (index) => x(index) ?? plot.left,
                  x.bandwidth(),
                );
                timeRangeSelection.extentRef.current = timeExtent;
                const canSelectTime =
                  timeExtent !== null && timeRangeSelection.armed;
                const rangeSelectionActive =
                  timeRangeSelection.dragActiveRef.current ||
                  timeRangeSelection.selection !== null;

                if (
                  width <= 0 ||
                  height <= 0 ||
                  plot.width <= 0 ||
                  plot.height <= 0
                ) {
                  return (
                    <svg width={width} height={height} aria-hidden="true" />
                  );
                }

                return (
                  <ChartTooltip>
                    {({
                      activeIndex: tooltipIndex,
                      getReferenceProps,
                      hideTooltip,
                    }) => {
                      hideTooltipRef.current = hideTooltip;
                      const plotRect = {
                        left: plot.left,
                        top: plot.top,
                        width: plot.width,
                        height: plot.height,
                      };
                      return (
                        <CartesianChart
                          width={width}
                          height={height}
                          ariaLabel={
                            layout === "grouped"
                              ? "Grouped bar chart"
                              : "Stacked bar chart"
                          }
                          plot={plot}
                          yTicks={yTicks}
                          y={y}
                          valueFormatter={valueFormatter}
                          zeroY={min < 0 ? y(0) : undefined}
                          activeX={
                            !rangeSelectionActive &&
                            activeIndex >= 0 &&
                            data[activeIndex]
                              ? {
                                  key: data[activeIndex].key,
                                  x:
                                    (x(activeIndex) ?? plot.left) +
                                    x.bandwidth() / 2,
                                  label: tickFormatter(data[activeIndex].key),
                                }
                              : undefined
                          }
                          xAxis={
                            hideXAxisLabels
                              ? undefined
                              : {
                                  ticks: xTicks,
                                  showCategoryTicks: layout === "grouped",
                                  alignment: "center",
                                }
                          }
                        >
                          {canSelectTime ? (
                            <TimeRangeSelectionTarget
                              plot={plotRect}
                              onPointerDown={timeRangeSelection.onPointerDown}
                            />
                          ) : null}
                          {data.map((datum, index) => {
                            const left = x(index);
                            if (left === undefined) return null;
                            let positive = 0;
                            let negative = 0;
                            const items = visibleSeries.flatMap((item) => {
                              const value = datum.values[item.id];
                              return typeof value === "number" &&
                                Number.isFinite(value)
                                ? [
                                    {
                                      id: item.id,
                                      label: item.label,
                                      value: valueFormatter(value),
                                      color: item.color,
                                    },
                                  ]
                                : [];
                            });
                            const lineValue = lineValues[index];
                            if (
                              line &&
                              lineValue !== null &&
                              lineValue !== undefined
                            )
                              items.push({
                                id: LINE_ID,
                                label: line.label,
                                value: valueFormatter(lineValue),
                                color: line.color,
                              });
                            const columnOpens =
                              Boolean(onSelect) &&
                              visibleSeries.some((item) => {
                                const value = datum.values[item.id];
                                if (
                                  typeof value !== "number" ||
                                  !Number.isFinite(value)
                                )
                                  return false;
                                return (
                                  canSelect?.({
                                    key: datum.key,
                                    seriesId: item.id,
                                  }) ?? true
                                );
                              });
                            const referenceProps = getReferenceProps(
                              items.length > 0
                                ? {
                                    type: "items",
                                    index,
                                    heading: tooltipFormatter(datum.key),
                                    hint: columnOpens
                                      ? "Click to view"
                                      : undefined,
                                    anchor: {
                                      type: "point",
                                      x: left + x.bandwidth() / 2,
                                      y:
                                        layout === "grouped"
                                          ? Math.min(
                                              y(0),
                                              ...visibleSeries.flatMap(
                                                (item) => {
                                                  const value =
                                                    datum.values[item.id];
                                                  return typeof value ===
                                                    "number" &&
                                                    Number.isFinite(value)
                                                    ? [y(value)]
                                                    : [];
                                                },
                                              ),
                                            )
                                          : y(totals[index]?.positive ?? 0),
                                    },
                                    items: items.sort(
                                      (a, b) =>
                                        Number(a.id === LINE_ID) -
                                          Number(b.id === LINE_ID) ||
                                        (datum.values[b.id] ?? 0) -
                                          (datum.values[a.id] ?? 0),
                                    ),
                                  }
                                : {
                                    type: "empty",
                                    index,
                                    heading: tooltipFormatter(datum.key),
                                    anchor: {
                                      type: "chart-column",
                                      x: left + x.bandwidth() / 2,
                                    },
                                  },
                            );
                            return (
                              <g key={`${datum.key}-${index}`}>
                                <defs>
                                  <clipPath id={`${clipId}-positive-${index}`}>
                                    <path
                                      d={barPath({
                                        left,
                                        top: y(totals[index]?.positive ?? 0),
                                        width: x.bandwidth(),
                                        height:
                                          y(0) -
                                          y(totals[index]?.positive ?? 0),
                                        radius: BAR_RADIUS,
                                        roundTop: true,
                                      })}
                                    />
                                  </clipPath>
                                  <clipPath id={`${clipId}-negative-${index}`}>
                                    <path
                                      d={barPath({
                                        left,
                                        top: y(0),
                                        width: x.bandwidth(),
                                        height:
                                          y(totals[index]?.negative ?? 0) -
                                          y(0),
                                        radius: BAR_RADIUS,
                                        roundTop: false,
                                      })}
                                    />
                                  </clipPath>
                                </defs>
                                <rect
                                  x={left}
                                  y={plot.top}
                                  width={x.bandwidth()}
                                  height={plot.height}
                                  fill="transparent"
                                  aria-hidden="true"
                                  className={
                                    canSelectTime
                                      ? "cursor-crosshair"
                                      : undefined
                                  }
                                  style={
                                    canSelectTime
                                      ? timeRangeSelectionPointerStyle
                                      : undefined
                                  }
                                  {...referenceProps}
                                  onPointerDown={
                                    canSelectTime
                                      ? timeRangeSelection.onPointerDown
                                      : undefined
                                  }
                                  onPointerEnter={(event) => {
                                    if (rangeSelectionActive) return;
                                    referenceProps.onPointerEnter(event);
                                    setHoveredIndex(index);
                                    sync?.onActiveKeyChange(datum.key);
                                  }}
                                  onPointerMove={(event) => {
                                    if (rangeSelectionActive) return;
                                    referenceProps.onPointerMove(event);
                                    setHoveredIndex(index);
                                    sync?.onActiveKeyChange(datum.key);
                                  }}
                                  onPointerLeave={() => {
                                    if (
                                      timeRangeSelection.dragActiveRef.current
                                    )
                                      return;
                                    referenceProps.onPointerLeave();
                                    setHoveredIndex(undefined);
                                    sync?.onActiveKeyChange(undefined);
                                  }}
                                />
                                {visibleSeries.map((item, seriesIndex) => {
                                  const value = datum.values[item.id];
                                  if (
                                    typeof value !== "number" ||
                                    !Number.isFinite(value)
                                  )
                                    return null;
                                  let start = 0;
                                  if (layout === "stacked") {
                                    start = value >= 0 ? positive : negative;
                                  }
                                  if (value >= 0) positive += value;
                                  else negative += value;
                                  const top =
                                    value === 0
                                      ? y(start) - 1
                                      : Math.min(y(start), y(start + value));
                                  const barHeight = Math.max(
                                    1,
                                    Math.abs(y(start) - y(start + value)),
                                  );
                                  let colorStrength = 100;
                                  if (
                                    highlightedId !== undefined &&
                                    item.id !== highlightedId
                                  )
                                    colorStrength = 20;
                                  else if (
                                    tooltipIndex !== undefined &&
                                    tooltipIndex !== index
                                  )
                                    colorStrength = 30;
                                  const barWidth =
                                    layout === "grouped"
                                      ? x.bandwidth() /
                                        Math.max(visibleSeries.length, 1)
                                      : x.bandwidth();
                                  const barLeft =
                                    left +
                                    (layout === "grouped"
                                      ? seriesIndex * barWidth
                                      : 0);
                                  const seriesBarPath = barPath({
                                    left: barLeft,
                                    top,
                                    width: barWidth,
                                    height: barHeight,
                                    radius: BAR_RADIUS,
                                    roundTop: value >= 0,
                                  });
                                  const fill =
                                    colorStrength === 100
                                      ? item.color
                                      : `color-mix(in srgb, ${item.color} ${colorStrength}%, hsl(var(--background)))`;
                                  const opens =
                                    Boolean(onSelect) &&
                                    (canSelect?.({
                                      key: datum.key,
                                      seriesId: item.id,
                                    }) ??
                                      true);
                                  let segmentCursor: string | undefined;
                                  if (opens) segmentCursor = "cursor-pointer";
                                  else if (canSelectTime)
                                    segmentCursor = "cursor-crosshair";
                                  let segmentPointerStyle:
                                    | {
                                        cursor: "pointer";
                                        touchAction?: "pan-y";
                                      }
                                    | typeof timeRangeSelectionPointerStyle
                                    | undefined;
                                  if (opens && canSelectTime)
                                    segmentPointerStyle = {
                                      cursor: "pointer",
                                      touchAction: "pan-y",
                                    };
                                  else if (opens)
                                    segmentPointerStyle = { cursor: "pointer" };
                                  else if (canSelectTime)
                                    segmentPointerStyle =
                                      timeRangeSelectionPointerStyle;
                                  const sharedBarProps = {
                                    fill,
                                    role: "graphics-symbol" as const,
                                    tabIndex: 0,
                                    "aria-label": `${item.label}: ${valueFormatter(value)}`,
                                    className: [
                                      segmentCursor,
                                      "outline-hidden transition-[fill] focus-visible:outline-2 focus-visible:outline-offset-2",
                                    ]
                                      .filter(Boolean)
                                      .join(" "),
                                    style: {
                                      transitionDuration:
                                        CHART_TRANSITION_DURATION,
                                      ...segmentPointerStyle,
                                    },
                                    ...referenceProps,
                                    onPointerDown: (
                                      event: React.PointerEvent<SVGElement>,
                                    ) => {
                                      barSelectDraggedRef.current = false;
                                      if (canSelectTime)
                                        timeRangeSelection.onPointerDown(event);
                                    },
                                    onClick:
                                      opens && onSelect
                                        ? () => {
                                            if (barSelectDraggedRef.current)
                                              return;
                                            if (item.id === LINE_ID) return;
                                            onSelect({
                                              key: datum.key,
                                              seriesId: item.id,
                                            });
                                          }
                                        : undefined,
                                    onKeyDown:
                                      opens && onSelect
                                        ? (
                                            event: React.KeyboardEvent<SVGElement>,
                                          ) => {
                                            if (
                                              event.key !== "Enter" &&
                                              event.key !== " "
                                            )
                                              return;
                                            event.preventDefault();
                                            if (item.id === LINE_ID) return;
                                            onSelect({
                                              key: datum.key,
                                              seriesId: item.id,
                                            });
                                          }
                                        : undefined,
                                    onPointerEnter: (
                                      event: React.PointerEvent<SVGElement>,
                                    ) => {
                                      if (rangeSelectionActive) return;
                                      referenceProps.onPointerEnter(event);
                                      setHoveredIndex(index);
                                      sync?.onActiveKeyChange(datum.key);
                                    },
                                    onPointerMove: (
                                      event: React.PointerEvent<SVGElement>,
                                    ) => {
                                      if (rangeSelectionActive) return;
                                      referenceProps.onPointerMove(event);
                                      setHoveredIndex(index);
                                      sync?.onActiveKeyChange(datum.key);
                                    },
                                    onFocus: (
                                      event: React.FocusEvent<SVGElement>,
                                    ) => {
                                      referenceProps.onFocus(event);
                                      setHoveredIndex(index);
                                      sync?.onActiveKeyChange(datum.key);
                                    },
                                    onPointerLeave: () => {
                                      referenceProps.onPointerLeave();
                                      setHoveredIndex(undefined);
                                      sync?.onActiveKeyChange(undefined);
                                    },
                                    onBlur: () => {
                                      referenceProps.onBlur();
                                      setHoveredIndex(undefined);
                                      sync?.onActiveKeyChange(undefined);
                                    },
                                  };
                                  if (layout === "stacked") {
                                    return (
                                      <rect
                                        key={item.id}
                                        x={barLeft}
                                        y={top}
                                        width={barWidth}
                                        height={barHeight}
                                        clipPath={
                                          value === 0
                                            ? undefined
                                            : `url(#${clipId}-${value >= 0 ? "positive" : "negative"}-${index})`
                                        }
                                        {...sharedBarProps}
                                      />
                                    );
                                  }
                                  return (
                                    <path
                                      key={item.id}
                                      d={seriesBarPath}
                                      {...sharedBarProps}
                                    />
                                  );
                                })}
                              </g>
                            );
                          })}
                          {line ? (
                            <BarChartLineOverlay
                              values={lineValues}
                              color={line.color}
                              activeIndex={activeIndex}
                              x={(index) =>
                                (x(index) ?? plot.left) + x.bandwidth() / 2
                              }
                              y={y}
                            />
                          ) : null}
                          {timeExtent && timeRangeSelection.selection ? (
                            <TimeRangeSelectionBand
                              selection={timeRangeSelection.selection}
                              extent={timeExtent}
                              plot={plotRect}
                            />
                          ) : null}
                        </CartesianChart>
                      );
                    }}
                  </ChartTooltip>
                );
              }}
            </CartesianLayout>
          )}
        </ChartContainer>
      </div>
      {showLegend ? (
        <ChartLegend
          selection={
            legend.interaction === "toggle"
              ? {
                  allSelected: hiddenIds.size === 0,
                  onAllSelectedChange: (selected) => {
                    setLegendState({
                      ...effectiveState,
                      visibilityOverrides: new Map(
                        series.map((item) => [item.id, !selected]),
                      ),
                    });
                    legend.onAfterInteraction?.(
                      selected ? "select_all" : "clear_all",
                    );
                  },
                }
              : undefined
          }
          items={series
            .map<ChartLegendItem>((item) => {
              const hidden = hiddenIds.has(item.id);
              const focused = highlightedId === item.id;
              let label = `Show only ${item.label}`;
              if (legend.interaction === "toggle")
                label = hidden ? `Show ${item.label}` : `Hide ${item.label}`;
              else if (focused) label = "Show all series";
              const summary = summaries.get(item.id);
              return {
                id: item.id,
                label: item.label,
                color: item.color,
                value:
                  legend.summary === "sum" &&
                  summary !== null &&
                  summary !== undefined
                    ? { label: "Sum", value: valueFormatter(summary) }
                    : undefined,
                muted:
                  hidden ||
                  (legend.interaction === "highlight" &&
                    highlightedId !== undefined &&
                    !focused),
                action: {
                  label,
                  pressed: legend.interaction === "toggle" ? !hidden : focused,
                  onClick: () => {
                    if (legend.interaction === "toggle") {
                      const next = new Map(visibilityOverrides);
                      next.set(item.id, !hidden);
                      setLegendState({
                        ...effectiveState,
                        visibilityOverrides: next,
                      });
                    } else {
                      setLegendState({
                        ...effectiveState,
                        highlightedId: focused ? undefined : item.id,
                      });
                    }
                    legend.onAfterInteraction?.("toggle");
                  },
                },
              };
            })
            .concat(
              line
                ? [{ id: LINE_ID, label: line.label, color: line.color }]
                : [],
            )}
        />
      ) : null}
    </div>
  );
}
