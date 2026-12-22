/* eslint-disable @typescript-eslint/no-use-before-define */
"use client";

import { useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { scaleLinear, scalePoint, scaleUtc } from "d3-scale";
import { area, line } from "d3-shape";

import { ChartContainer } from "@/src/components/design-system/charts/internal/ChartContainer.pure";
import { CHART_TRANSITION_DURATION } from "@/src/components/design-system/charts/constants.pure";
import { CartesianChart } from "@/src/components/design-system/charts/internal/CartesianChart.pure";
import { ChartActiveLine } from "@/src/components/design-system/charts/internal/ChartActiveLine.pure";
import { CartesianLayout } from "@/src/components/design-system/charts/internal/CartesianLayout.pure";
import {
  getValueDomain,
  type ValueBounds,
} from "@/src/components/design-system/charts/internal/fns/getValueDomain.pure";
import { createLogYAxis } from "@/src/components/design-system/charts/internal/fns/createLogYAxis.pure";
import { measureYTickLabelWidth } from "@/src/components/design-system/charts/internal/fns/measureYTickLabelWidth.pure";
import { ChartLegend } from "@/src/components/design-system/charts/internal/ChartLegend.pure";
import { ChartTooltip } from "@/src/components/design-system/charts/internal/ChartTooltip/ChartTooltip.pure";
import { TimeRangeSelectionBand } from "@/src/components/design-system/charts/internal/TimeRangeSelectionBand.pure";
import { TimeRangeSelectionTarget } from "@/src/components/design-system/charts/internal/TimeRangeSelectionTarget.pure";
import type { TimeExtent } from "@/src/components/design-system/charts/internal/timeRangeSelectionMath.pure";
import {
  timeRangeSelectionPointerStyle,
  useChartTimeRangeSelect,
  type ChartTimeRangeSync,
} from "@/src/components/design-system/charts/internal/useChartTimeRangeSelect.pure";

type LineChartValues = {
  values: Record<string, number | null>;
};

type TimeLineChartDatum = LineChartValues & { x: Date };
type CategoryLineChartDatum = LineChartValues & { x: string };

type LineChartSeries = {
  id: string;
  label: string;
  color: string;
  /** Area fill; falls back to `color`. */
  fillColor?: string;
};

type ConfiguredLineChartSeries = LineChartSeries & {
  emphasis?: "default" | "dimmed" | "emphasized";
};

type ChartLegendInteraction = "toggle" | "select_all" | "clear_all";

export type LineChartLegend =
  | { visibility: "hidden" }
  | ({
      visibility: "auto" | "visible";
      summary: "none" | "sum";
      /**
       * Observes legend actions for analytics. The chart owns the selection state.
       * Avoid using this callback to synchronize selection with a parent.
       */
      onAfterInteraction?: (action: ChartLegendInteraction) => void;
    } & (
      | { interaction: "highlight" }
      | { interaction: "toggle"; maxVisibleSeries?: number }
    ));

export type LineChartThreshold = {
  value: number;
  color: string;
  fillColor?: string;
  label?: string;
  region?: "above" | "below" | "equal" | "not-equal";
  lineStyle?: "solid" | "dashed";
};

type CommonLineChartProps = {
  series: LineChartSeries[];
  valueFormatter?: (value: number) => string;
  showDataPointDots?: boolean;
  connectNulls?: boolean;
  thresholds?: LineChartThreshold[];
  ariaLabel?: string;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
  legend?: LineChartLegend;
  /** compactYAxis shrinks the y-axis gutter to fit short tick labels. */
  compactYAxis?: boolean;
  /** yBounds keeps the value axis inside these limits, so the padding around a flat series stops at them. */
  yBounds?: ValueBounds;
  /** `"linear"` is the ordinary axis. `"symlog"` compresses wide ranges. */
  yScale?: "linear" | "symlog";
  /**
   * Commits a horizontal drag on a time-series plot. Charts without this
   * prop do not select.
   */
  onTimeRangeSelect?: (range: { from: Date; to: Date }) => void;
  /**
   * In-progress window shared by charts that receive the same object, the
   * same way `sync` shares the hover key.
   */
  timeRangeSync?: ChartTimeRangeSync;
};

type LineChartProps = CommonLineChartProps &
  (
    | {
        data: TimeLineChartDatum[];
        xAxis: {
          type: "time";
        };
      }
    | {
        data: CategoryLineChartDatum[];
        xAxis: {
          type: "category";
          labels?: "visible" | "hidden";
          tickFormatter?: (value: string) => string;
          tooltipFormatter?: (value: string) => string;
        };
      }
  );

type NormalizedDatum = LineChartValues & {
  key: string;
  x: Date | string;
};

const CATEGORY_TICK_GAP = 16;
const SERIES_HOVER_DISTANCE = 10;
const MAX_VISIBLE_POINT_RADIUS = 4;
const defaultValueFormatter = (value: number) => value.toLocaleString();

const getSeriesSummaries = (
  data: LineChartProps["data"],
  series: LineChartSeries[],
) =>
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
          ? values.reduce((total, value) => total + value, 0)
          : null,
      ] as const;
    }),
  );

const getInitiallyHiddenSeriesIds = (
  series: LineChartSeries[],
  summaries: Map<string, number | null>,
  legend: LineChartLegend | undefined,
) => {
  if (
    legend?.visibility === "hidden" ||
    legend?.interaction !== "toggle" ||
    legend.maxVisibleSeries === undefined
  ) {
    return new Set<string>();
  }
  const ranked = [...series].sort(
    (left, right) =>
      (summaries.get(right.id) ?? -Infinity) -
      (summaries.get(left.id) ?? -Infinity),
  );
  const visible = new Set(
    ranked
      .slice(0, Math.max(0, legend.maxVisibleSeries))
      .map((item) => item.id),
  );
  return new Set(
    series.flatMap((item) => (visible.has(item.id) ? [] : [item.id])),
  );
};

function useLineChartLegend(
  data: LineChartProps["data"],
  series: LineChartSeries[],
  legend: LineChartLegend | undefined,
) {
  const summaries = useMemo(
    () => getSeriesSummaries(data, series),
    [data, series],
  );
  const initialHidden = useMemo(
    () => getInitiallyHiddenSeriesIds(series, summaries, legend),
    [legend, series, summaries],
  );
  const legendInteraction =
    legend?.visibility === "auto" || legend?.visibility === "visible"
      ? legend.interaction
      : "";
  const maxVisibleSeries =
    (legend?.visibility === "auto" || legend?.visibility === "visible") &&
    legend.interaction === "toggle"
      ? (legend.maxVisibleSeries ?? "")
      : "";
  const seedKey = `${legend?.visibility ?? "hidden"}|${legendInteraction}|${maxVisibleSeries}|${JSON.stringify(series.map((item) => item.id).sort())}`;
  const [legendState, setLegendState] = useState({
    seedKey,
    highlightedSeriesId: undefined as string | undefined,
    hiddenSeriesIds: initialHidden,
  });
  const effectiveLegendState =
    legendState.seedKey === seedKey
      ? legendState
      : {
          seedKey,
          highlightedSeriesId: undefined,
          hiddenSeriesIds: initialHidden,
        };
  const { highlightedSeriesId, hiddenSeriesIds } = effectiveLegendState;

  const toggleSeries = (seriesId: string) => {
    const next = new Set(hiddenSeriesIds);
    if (next.has(seriesId)) next.delete(seriesId);
    else next.add(seriesId);
    setLegendState({ ...effectiveLegendState, hiddenSeriesIds: next });
  };
  const highlightSeries = (seriesId: string) => {
    setLegendState({
      ...effectiveLegendState,
      highlightedSeriesId:
        highlightedSeriesId === seriesId ? undefined : seriesId,
    });
  };
  const setAllSeriesHidden = (hidden: boolean) => {
    setLegendState({
      ...effectiveLegendState,
      hiddenSeriesIds: new Set(hidden ? series.map((item) => item.id) : []),
    });
  };
  const configuredSeries = useMemo(
    () =>
      series.flatMap<ConfiguredLineChartSeries>((item) => {
        if (hiddenSeriesIds.has(item.id)) return [];
        let emphasis: ConfiguredLineChartSeries["emphasis"] = "dimmed";
        if (highlightedSeriesId === undefined) emphasis = "default";
        else if (highlightedSeriesId === item.id) emphasis = "emphasized";
        return [
          {
            ...item,
            emphasis,
          },
        ];
      }),
    [series, hiddenSeriesIds, highlightedSeriesId],
  );

  return {
    configuredSeries,
    hiddenSeriesIds,
    highlightedSeriesId,
    highlightSeries,
    summaries,
    setAllSeriesHidden,
    toggleSeries,
  };
}

const normalizeLineChartData = (
  data: LineChartProps["data"],
  xAxisType: LineChartProps["xAxis"]["type"],
) => {
  if (xAxisType === "time") {
    return data
      .map((datum) => ({
        ...datum,
        key: String(datum.x instanceof Date ? datum.x.getTime() : datum.x),
      }))
      .sort((left, right) => {
        const leftTime = left.x instanceof Date ? left.x.getTime() : Number.NaN;
        const rightTime =
          right.x instanceof Date ? right.x.getTime() : Number.NaN;
        return leftTime - rightTime;
      });
  }
  return data.map((datum) => ({
    ...datum,
    key: String(datum.x),
  }));
};

const getThresholdRegions = (
  threshold: LineChartThreshold,
  y: number,
  top: number,
  plotHeight: number,
) => {
  const epsilon = Math.max(plotHeight * 0.01, 2);
  if (threshold.region === "above") return [[top, y - top]];
  if (threshold.region === "below") {
    return [[y, top + plotHeight - y]];
  }
  if (threshold.region === "equal") return [[y - epsilon, epsilon * 2]];
  if (threshold.region === "not-equal") {
    return [
      [top, y - epsilon - top],
      [y + epsilon, top + plotHeight - y - epsilon],
    ];
  }
  return [];
};

export function SeriesChartCore(
  props: LineChartProps & { areaVariant?: boolean; areaStacked?: boolean },
) {
  const {
    data,
    series,
    valueFormatter = defaultValueFormatter,
    legend,
  } = props;
  const [activeSeriesId, setActiveSeriesId] = useState<string>();
  const {
    configuredSeries,
    hiddenSeriesIds,
    highlightedSeriesId,
    highlightSeries,
    summaries,
    setAllSeriesHidden,
    toggleSeries,
  } = useLineChartLegend(data, series, legend);
  const showLegend =
    legend?.visibility === "visible" ||
    (legend?.visibility === "auto" && series.length > 1);

  return (
    <div className="flex size-full min-w-0 flex-col">
      <div className="min-h-0 flex-1">
        <ChartContainer>
          {({ width, height }) => (
            <CartesianLayout
              measureYTickLabel={measureYTickLabelWidth}
              width={width}
              height={height}
              showXAxisLabels={
                props.xAxis.type !== "category" ||
                props.xAxis.labels !== "hidden"
              }
              compactYAxis={props.compactYAxis}
            >
              {(layout) => (
                <LineChartContent
                  {...props}
                  {...layout}
                  series={configuredSeries}
                  onActiveSeriesChange={setActiveSeriesId}
                  width={width}
                  height={height}
                />
              )}
            </CartesianLayout>
          )}
        </ChartContainer>
      </div>
      {showLegend ? (
        <ChartLegend
          selection={
            legend.interaction === "toggle"
              ? {
                  allSelected: hiddenSeriesIds.size === 0,
                  onAllSelectedChange: (selected) => {
                    setAllSeriesHidden(!selected);
                    legend.onAfterInteraction?.(
                      selected ? "select_all" : "clear_all",
                    );
                  },
                }
              : undefined
          }
          items={series.map((item) => {
            const hidden = hiddenSeriesIds.has(item.id);
            const focused = highlightedSeriesId === item.id;
            const toggleLabel = hidden
              ? `Show ${item.label}`
              : `Hide ${item.label}`;
            const highlightLabel = focused
              ? "Show all series"
              : `Show only ${item.label}`;
            const label =
              legend.interaction === "toggle" ? toggleLabel : highlightLabel;
            return {
              id: item.id,
              label: item.label,
              color: props.areaVariant
                ? (item.fillColor ?? item.color)
                : item.color,
              value:
                legend.summary === "sum" && summaries.get(item.id) !== null
                  ? {
                      label: "Sum",
                      value: valueFormatter(summaries.get(item.id) ?? 0),
                    }
                  : undefined,
              muted:
                hidden ||
                (activeSeriesId !== undefined
                  ? activeSeriesId !== item.id
                  : legend.interaction !== "toggle" &&
                    highlightedSeriesId !== undefined &&
                    !focused),
              action: {
                label,
                pressed: legend.interaction === "toggle" ? !hidden : focused,
                onClick: () => {
                  if (legend.interaction === "toggle") {
                    toggleSeries(item.id);
                  } else {
                    highlightSeries(item.id);
                  }
                  legend.onAfterInteraction?.("toggle");
                },
              },
            };
          })}
        />
      ) : null}
    </div>
  );
}

function LineChartContent(
  props: Omit<LineChartProps, "series"> & {
    areaVariant?: boolean;
    areaStacked?: boolean;
    series: ConfiguredLineChartSeries[];
    onActiveSeriesChange: (seriesId: string | undefined) => void;
    width: number;
    height: number;
    measuredPlot: { left: number; top: number; width: number; height: number };
    maxYTicks: number;
    plotForTicks: (labels: string[]) => {
      left: number;
      top: number;
      width: number;
      height: number;
    };
  },
) {
  const {
    series,
    valueFormatter = defaultValueFormatter,
    showDataPointDots = false,
    connectNulls = false,
    areaVariant,
    areaStacked = false,
    thresholds = [],
    ariaLabel = areaVariant ? "Area chart" : "Line chart",
    sync,
    onTimeRangeSelect,
    timeRangeSync,
    onActiveSeriesChange,
    width,
    height,
    xAxis,
    measuredPlot,
    maxYTicks,
    plotForTicks,
    yBounds,
    yScale: yScaleMode = "linear",
  } = props;
  const [hoveredIndex, setHoveredIndex] = useState<number>();
  const [hoveredSeriesId, setHoveredSeriesId] = useState<string>();
  const hideTooltipRef = useRef<() => void>(() => {});
  const timeRangeSelection = useChartTimeRangeSelect(
    onTimeRangeSelect,
    timeRangeSync,
    () => {
      hideTooltipRef.current();
      setHoveredIndex(undefined);
      setHoveredSeriesId(undefined);
      onActiveSeriesChange(undefined);
      sync?.onActiveKeyChange(undefined);
    },
  );
  const areaGradientId = useId();
  const showXAxisLabels =
    xAxis.type !== "category" || xAxis.labels !== "hidden";
  const plotHeight = measuredPlot.height;
  const yRangePadding = Math.min(MAX_VISIBLE_POINT_RADIUS, plotHeight / 2);

  const data = useMemo<NormalizedDatum[]>(
    () => normalizeLineChartData(props.data, props.xAxis.type),
    [props.data, props.xAxis.type],
  );
  const stackedValues = useMemo(() => {
    if (!areaStacked) return [];
    return data.map((datum) => {
      let positive = 0;
      let negative = 0;
      const offsets = new Map<string, { base: number; top: number }>();
      for (const item of series) {
        const value = datum.values[item.id];
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        const base = value >= 0 ? positive : negative;
        const top = base + value;
        offsets.set(item.id, { base, top });
        if (value >= 0) positive = top;
        else negative = top;
      }
      return offsets;
    });
  }, [areaStacked, data, series]);
  const { scale: yScale, ticks: yTicks } = useMemo(() => {
    const values = areaStacked
      ? stackedValues.flatMap((offsets) =>
          [...offsets.values()].flatMap(({ base, top }) => [base, top]),
        )
      : data.flatMap((datum) =>
          series.flatMap((item) => {
            const value = datum.values[item.id];
            return typeof value === "number" && Number.isFinite(value)
              ? [value]
              : [];
          }),
        );
    values.push(...thresholds.map((threshold) => threshold.value));
    const options = { includeZero: areaVariant === true, bounds: yBounds };
    const range = [
      measuredPlot.top + plotHeight - yRangePadding,
      measuredPlot.top + yRangePadding,
    ];
    if (yScaleMode === "symlog") {
      const { scale, ticks } = createLogYAxis(values, maxYTicks, options);
      return { scale: scale.range(range), ticks };
    }
    const scale = scaleLinear()
      .domain(getValueDomain(values, options))
      .nice(maxYTicks)
      .range(range);
    return { scale, ticks: scale.ticks(maxYTicks) };
  }, [
    data,
    areaVariant,
    areaStacked,
    stackedValues,
    maxYTicks,
    measuredPlot.top,
    plotHeight,
    series,
    thresholds,
    yBounds,
    yScaleMode,
    yRangePadding,
  ]);

  const tickPlot = plotForTicks(yTicks.map(valueFormatter));
  // The plot ends a dot's radius before the chart's right edge, so the last point's dot fits.
  const plotWidth = Math.max(0, tickPlot.width - MAX_VISIBLE_POINT_RADIUS);
  const plot = { ...tickPlot, width: plotWidth };
  const LEFT_MARGIN = plot.left;
  const TOP_MARGIN = plot.top;

  const categoryScale = useMemo(
    () =>
      scalePoint<string>()
        .domain(data.map((datum) => datum.key))
        .range([LEFT_MARGIN, LEFT_MARGIN + plotWidth])
        .padding(data.length > 1 ? 0 : 0.5),
    [LEFT_MARGIN, data, plotWidth],
  );
  const timeScale = useMemo(() => {
    const timestamps = data.map((datum) =>
      datum.x instanceof Date ? datum.x.getTime() : Number.NaN,
    );
    let min = Math.min(...timestamps);
    let max = Math.max(...timestamps);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0;
      max = 1;
    }
    return scaleUtc()
      .domain([new Date(min), new Date(max)])
      .range([LEFT_MARGIN, LEFT_MARGIN + plotWidth]);
  }, [LEFT_MARGIN, data, plotWidth]);
  const hasTimeSpan =
    xAxis.type === "time" &&
    plotWidth > 0 &&
    plotHeight > 0 &&
    data.some(
      (datum) => datum.x instanceof Date && Number.isFinite(datum.x.getTime()),
    ) &&
    timeScale.domain()[1]!.getTime() > timeScale.domain()[0]!.getTime();
  const timeExtent: TimeExtent | null = hasTimeSpan
    ? {
        startMs: timeScale.domain()[0]!.getTime(),
        endMs: timeScale.domain()[1]!.getTime(),
        startX: timeScale.range()[0]!,
        endX: timeScale.range()[1]!,
      }
    : null;
  timeRangeSelection.extentRef.current = timeExtent;
  const canSelectTime = timeExtent !== null && timeRangeSelection.armed;
  const getX = (datum: NormalizedDatum) =>
    datum.x instanceof Date
      ? timeScale(datum.x)
      : (categoryScale(datum.key) ?? LEFT_MARGIN);
  const timeDataDates = data.flatMap((datum) =>
    datum.x instanceof Date ? [datum.x] : [],
  );
  const timeTickDates = timeDataDates.filter(
    (date, index) =>
      index === 0 || date.getTime() !== timeDataDates[index - 1]!.getTime(),
  );
  const sortedTimes = timeTickDates.map((date) => date.getTime());
  const minTickGap = sortedTimes.reduce((gap, time, index) => {
    const distance = time - (sortedTimes[index - 1] ?? time);
    return distance > 0 ? Math.min(gap, distance) : gap;
  }, Infinity);
  // UTC-midnight date buckets must keep their calendar date; intraday instants use local time.
  const showTooltipTime = timeDataDates.some(
    (date, index) =>
      date.getUTCHours() !== 0 ||
      date.getUTCMinutes() !== 0 ||
      date.getUTCSeconds() !== 0 ||
      (index > 0 &&
        date.getTime() - timeDataDates[index - 1]!.getTime() <
          24 * 60 * 60 * 1000),
  );
  const crossesYear =
    (showTooltipTime
      ? timeTickDates[0]?.getFullYear()
      : timeTickDates[0]?.getUTCFullYear()) !==
    (showTooltipTime
      ? timeTickDates[timeTickDates.length - 1]?.getFullYear()
      : timeTickDates[timeTickDates.length - 1]?.getUTCFullYear());
  const distinctTickMonths = new Set(
    timeTickDates.map((date) =>
      showTooltipTime
        ? `${date.getFullYear()}-${date.getMonth()}`
        : `${date.getUTCFullYear()}-${date.getUTCMonth()}`,
    ),
  ).size;
  const formatTimeTick = (value: Date) =>
    value.toLocaleString("en-US", {
      ...(!showTooltipTime ? { timeZone: "UTC" } : {}),
      ...(Number.isFinite(minTickGap) &&
      minTickGap >= 28 * 24 * 60 * 60 * 1000 &&
      distinctTickMonths === timeTickDates.length
        ? { month: "short" as const, year: "numeric" as const }
        : {
            month: "short" as const,
            day: "numeric" as const,
            ...(crossesYear ? { year: "numeric" as const } : {}),
            ...(minTickGap < 24 * 60 * 60 * 1000
              ? { hour: "numeric" as const, minute: "2-digit" as const }
              : {}),
            ...(minTickGap < 60 * 60 * 1000
              ? { second: "2-digit" as const }
              : {}),
          }),
    });
  const categoryTickStep = Math.max(
    1,
    Math.ceil((80 * Math.max(1, data.length - 1)) / Math.max(1, plotWidth)),
  );
  const categoryTickIndices = data.flatMap((_, index) =>
    index % categoryTickStep === 0 &&
    (index === 0 ||
      ((data.length - 1 - index) * plotWidth) / Math.max(1, data.length - 1) >=
        80)
      ? [index]
      : [],
  );
  if (data.length > 1) categoryTickIndices.push(data.length - 1);
  const xTicks =
    xAxis.type === "time"
      ? timeTickDates.map((value) => ({
          key: String(value.getTime()),
          x: timeScale(value),
          label: formatTimeTick(value),
        }))
      : categoryTickIndices.map((index, tickIndex) => {
          const datum = data[index]!;
          const previous = categoryTickIndices[tickIndex - 1];
          const next = categoryTickIndices[tickIndex + 1];
          const gap = Math.min(
            previous === undefined ? Infinity : index - previous,
            next === undefined ? Infinity : next - index,
          );
          return {
            key: datum.key,
            x: getX(datum),
            label: xAxis.tickFormatter?.(String(datum.x)) ?? String(datum.x),
            maxWidth: Math.max(
              0,
              (plotWidth * (Number.isFinite(gap) ? gap : 1)) /
                Math.max(1, data.length - 1) -
                CATEGORY_TICK_GAP,
            ),
          };
        });
  const rangeSelectionActive =
    timeRangeSelection.dragActiveRef.current ||
    timeRangeSelection.selection !== null;
  const activeKey = (() => {
    if (rangeSelectionActive) return undefined;
    if (hoveredIndex === undefined) return sync?.activeKey;
    return data[hoveredIndex]?.key;
  })();
  const activeDatum = data.find((datum) => datum.key === activeKey);
  const formatXAxisTick = (datum: NormalizedDatum) => {
    if (xAxis.type === "time" && datum.x instanceof Date) {
      return formatTimeTick(datum.x);
    }
    if (xAxis.type === "category" && typeof datum.x === "string") {
      return xAxis.tickFormatter?.(datum.x) ?? datum.x;
    }
    return String(datum.x);
  };
  const activeXAxisTick = activeDatum
    ? {
        key: activeDatum.key,
        x: getX(activeDatum),
        label: formatXAxisTick(activeDatum),
      }
    : undefined;
  const showTooltipSeconds = timeDataDates.some(
    (date) => date.getUTCSeconds() !== 0,
  );
  const formatXTooltip = (datum: NormalizedDatum) => {
    if (xAxis.type === "time" && datum.x instanceof Date) {
      return datum.x.toLocaleString("en-US", {
        ...(!showTooltipTime ? { timeZone: "UTC" } : {}),
        month: "short",
        day: "numeric",
        year: "numeric",
        ...(showTooltipTime ? { hour: "numeric", minute: "2-digit" } : {}),
        ...(showTooltipSeconds ? { second: "2-digit" } : {}),
      });
    }
    if (xAxis.type === "category" && typeof datum.x === "string") {
      return xAxis.tooltipFormatter?.(datum.x) ?? datum.x;
    }
    return String(datum.x);
  };
  const lineGenerator = line<NormalizedDatum>()
    .x((datum: NormalizedDatum) => getX(datum))
    .y((datum: NormalizedDatum) => yScale(Number(datum.values.__current)))
    .defined(
      (datum: NormalizedDatum) => typeof datum.values.__current === "number",
    );
  const areaGenerator = area<NormalizedDatum>()
    .x((datum) => getX(datum))
    .y0((datum) => yScale(Number(datum.values.__base ?? 0)))
    .y1((datum) => yScale(Number(datum.values.__current)))
    .defined((datum) => typeof datum.values.__current === "number");

  const findNearestSeries = (
    event: PointerEvent<SVGRectElement>,
    index: number,
  ) => {
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return;
    const pointerY = event.clientY - svg.getBoundingClientRect().top;
    let distance = Infinity;
    let nearest: string[] = [];
    for (const item of series) {
      const value = data[index]?.values[item.id];
      if (typeof value !== "number") continue;
      const nextDistance = Math.abs(
        yScale(stackedValues[index]?.get(item.id)?.top ?? value) - pointerY,
      );
      if (nextDistance < distance - 1) {
        distance = nextDistance;
        nearest = [item.id];
      } else if (Math.abs(nextDistance - distance) <= 1) {
        nearest.push(item.id);
      }
    }
    // Only emphasize an unambiguous nearby line. Empty space and overlapping
    // lines retain equal emphasis rather than selecting an arbitrary series.
    const nearestSeriesId =
      distance <= SERIES_HOVER_DISTANCE && nearest.length === 1
        ? nearest[0]
        : undefined;
    setHoveredSeriesId(nearestSeriesId);
    if (!hasConfiguredEmphasis) onActiveSeriesChange(nearestSeriesId);
  };
  const hasDistinctColors = series.some(
    (item) => item.color !== series[0]?.color,
  );
  const hasConfiguredEmphasis = series.some(
    (item) => item.emphasis && item.emphasis !== "default",
  );
  const activeSeriesId = useMemo(() => {
    const configuredEmphasizedSeries = series.filter(
      (item) => item.emphasis === "emphasized",
    );
    if (configuredEmphasizedSeries.length === 1) {
      return configuredEmphasizedSeries[0]?.id;
    }
    if (!hasConfiguredEmphasis) return hoveredSeriesId;
    return undefined;
  }, [series, hasConfiguredEmphasis, hoveredSeriesId]);

  if (width <= 0 || height <= 0 || plotWidth <= 0 || plotHeight <= 0) {
    return <svg width={width} height={height} aria-hidden="true" />;
  }

  // Spans the y range, from the top gridline to the bottom one.
  const activeLine = activeXAxisTick ? (
    <ChartActiveLine
      x={activeXAxisTick.x}
      plot={{
        top: TOP_MARGIN + yRangePadding,
        height: plotHeight - 2 * yRangePadding,
      }}
    />
  ) : null;

  const seriesLayers = series.map((item) => {
    const seriesData = data.map((datum, index) => ({
      ...datum,
      values: {
        __current:
          stackedValues[index]?.get(item.id)?.top ??
          datum.values[item.id] ??
          null,
        __base: stackedValues[index]?.get(item.id)?.base ?? 0,
      },
    }));
    const drawnData = connectNulls
      ? seriesData.filter((datum) => datum.values.__current !== null)
      : seriesData;
    // The x-range of each unbroken stretch of the line.
    const runs: [number, number][] = [];
    drawnData.forEach((datum, index) => {
      if (datum.values.__current === null) return;
      const x = getX(datum);
      const run = runs[runs.length - 1];
      if (run && drawnData[index - 1]?.values.__current !== null) run[1] = x;
      else runs.push([x, x]);
    });
    return {
      item,
      seriesData,
      path: lineGenerator(drawnData),
      fillPath: areaVariant ? areaGenerator(drawnData) : null,
      runs,
      dimmed:
        item.emphasis === "dimmed" ||
        (!hasConfiguredEmphasis &&
          hoveredSeriesId !== undefined &&
          hoveredSeriesId !== item.id),
      emphasized:
        item.emphasis === "emphasized" ||
        (!hasConfiguredEmphasis && hoveredSeriesId === item.id),
    };
  });

  return (
    <ChartTooltip placementStrategy="chart-bottom">
      {({ activeIndex, getReferenceProps, hideTooltip }) => {
        hideTooltipRef.current = hideTooltip;
        const plotRect = {
          left: LEFT_MARGIN,
          top: TOP_MARGIN,
          width: plotWidth,
          height: plotHeight,
        };
        return (
          <CartesianChart
            width={width}
            height={height}
            ariaLabel={ariaLabel}
            plot={plot}
            yTicks={yTicks}
            y={yScale}
            valueFormatter={valueFormatter}
            categoryBoundaries={xAxis.type === "category"}
            zeroY={
              yScale.domain()[1] >= 0 &&
              data.some((datum) =>
                series.some((item) => (datum.values[item.id] ?? 0) < 0),
              )
                ? yScale(0)
                : undefined
            }
            activeX={activeXAxisTick}
            activeLine="children"
            xAxis={
              showXAxisLabels
                ? {
                    ticks: xTicks,
                    showCategoryTicks: xAxis.type === "category",
                  }
                : undefined
            }
          >
            {canSelectTime ? (
              <TimeRangeSelectionTarget
                plot={plotRect}
                onPointerDown={timeRangeSelection.onPointerDown}
              />
            ) : null}
            {thresholds.map((threshold, index) => {
              const y = yScale(threshold.value);
              const regions = getThresholdRegions(
                threshold,
                y,
                TOP_MARGIN,
                plotHeight,
              );
              return (
                <g key={`${threshold.value}-${index}`}>
                  {regions.map(([regionY, regionHeight], regionIndex) => (
                    <rect
                      key={regionIndex}
                      x={LEFT_MARGIN}
                      y={regionY}
                      width={plotWidth}
                      height={Math.max(0, regionHeight)}
                      fill={threshold.fillColor ?? threshold.color}
                      opacity={0.14}
                    />
                  ))}
                  <line
                    x1={LEFT_MARGIN}
                    x2={LEFT_MARGIN + plotWidth}
                    y1={y}
                    y2={y}
                    stroke={threshold.color}
                    strokeWidth={1.5}
                    strokeDasharray={
                      threshold.lineStyle === "dashed" ? "4 4" : undefined
                    }
                  />
                  {threshold.label ? (
                    <text
                      x={LEFT_MARGIN + plotWidth - 4}
                      y={y - 4}
                      textAnchor="end"
                      fill={threshold.color}
                      fontSize={11}
                    >
                      {threshold.label}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {areaVariant ? null : activeLine}

            {seriesLayers.map(
              (
                { item, path, fillPath, runs, dimmed, emphasized },
                seriesIndex,
              ) => (
                <g
                  key={item.id}
                  className="transition-opacity"
                  style={{ transitionDuration: CHART_TRANSITION_DURATION }}
                  opacity={areaVariant || !dimmed ? 1 : 0.2}
                >
                  {areaVariant ? (
                    <>
                      <defs>
                        <clipPath id={`${areaGradientId}-clip-${seriesIndex}`}>
                          {runs.map(([start, end]) => (
                            <rect
                              key={start}
                              x={start}
                              y={0}
                              width={end - start}
                              height={height}
                            />
                          ))}
                        </clipPath>
                        <linearGradient
                          id={`${areaGradientId}-${seriesIndex}`}
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0"
                            stopColor={`color-mix(in srgb, ${item.fillColor ?? item.color} ${dimmed ? 15 : 75}%, hsl(var(--background)))`}
                          />
                          <stop
                            offset="1"
                            stopColor={`color-mix(in srgb, ${item.fillColor ?? item.color} ${dimmed ? 5 : 25}%, hsl(var(--background)))`}
                          />
                        </linearGradient>
                      </defs>
                      <path
                        d={fillPath ?? undefined}
                        fill={`url(#${areaGradientId}-${seriesIndex})`}
                        pointerEvents="none"
                      />
                    </>
                  ) : null}
                  <path
                    d={path ?? undefined}
                    fill="none"
                    stroke={item.color}
                    strokeOpacity={areaVariant && dimmed ? 0.2 : undefined}
                    strokeWidth={emphasized ? 3 : 2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    clipPath={
                      areaVariant
                        ? `url(#${areaGradientId}-clip-${seriesIndex})`
                        : undefined
                    }
                  />
                </g>
              ),
            )}

            {/* Area fills would cover the line, so it sits above them and below the dots. */}
            {areaVariant ? activeLine : null}

            {seriesLayers.map(({ item, seriesData, dimmed }) => (
              <g
                key={item.id}
                className="transition-opacity"
                style={{ transitionDuration: CHART_TRANSITION_DURATION }}
                opacity={areaVariant || !dimmed ? 1 : 0.2}
              >
                {seriesData.map((datum, index) => {
                  const value = datum.values.__current;
                  if (typeof value !== "number") return null;
                  const previous = seriesData[index - 1]?.values.__current;
                  const next = seriesData[index + 1]?.values.__current;
                  const isolated = previous == null && next == null;
                  const active = activeIndex === index;
                  const activeForSeries =
                    active &&
                    (activeSeriesId === undefined ||
                      activeSeriesId === item.id);
                  if (!showDataPointDots && !isolated && !activeForSeries)
                    return null;
                  return (
                    <circle
                      key={datum.key}
                      data-active-data-point={activeForSeries ? "" : undefined}
                      cx={getX(datum)}
                      cy={yScale(value)}
                      r={activeForSeries ? 4 : 3}
                      fill={item.color}
                      pointerEvents="none"
                    />
                  );
                })}
              </g>
            ))}

            {data.map((datum, index) => {
              const currentX = getX(datum);
              const left =
                index === 0
                  ? LEFT_MARGIN
                  : (getX(data[index - 1] ?? datum) + currentX) / 2;
              const right =
                index === data.length - 1
                  ? LEFT_MARGIN + plotWidth
                  : (currentX + getX(data[index + 1] ?? datum)) / 2;
              const values = series
                .flatMap((item) => {
                  const value = datum.values[item.id];
                  return typeof value === "number" ? [{ item, value }] : [];
                })
                .sort((left, right) => right.value - left.value);
              const first = values[0];
              const heading = formatXTooltip(datum);
              const swatchColor = (item: LineChartSeries) =>
                areaVariant ? (item.fillColor ?? item.color) : item.color;
              const tooltipItems = values.map(({ item, value }) => ({
                id: item.id,
                label: item.label,
                value: valueFormatter(value),
                color: hasDistinctColors ? swatchColor(item) : undefined,
              }));
              const referenceProps = getReferenceProps(
                first
                  ? {
                      type: "items",
                      index,
                      heading,
                      anchor:
                        values.length === 1
                          ? {
                              type: "point" as const,
                              x: currentX,
                              y: yScale(
                                stackedValues[index]?.get(first.item.id)?.top ??
                                  first.value,
                              ),
                            }
                          : { type: "chart-column" as const, x: currentX },
                      emphasizedItemId:
                        series.find((item) => item.emphasis === "emphasized")
                          ?.id ??
                        (!hasConfiguredEmphasis ? hoveredSeriesId : undefined),
                      items: tooltipItems,
                    }
                  : {
                      type: "empty",
                      index,
                      heading,
                      anchor: {
                        type: "chart-column",
                        x: currentX,
                      },
                    },
              );
              return (
                <g key={datum.key}>
                  <rect
                    x={left}
                    y={TOP_MARGIN}
                    width={Math.max(1, right - left)}
                    height={plotHeight}
                    fill="transparent"
                    className={canSelectTime ? "cursor-crosshair" : undefined}
                    style={
                      canSelectTime ? timeRangeSelectionPointerStyle : undefined
                    }
                    {...referenceProps}
                    onPointerDown={
                      canSelectTime
                        ? timeRangeSelection.onPointerDown
                        : undefined
                    }
                    onPointerEnter={(event) => {
                      if (rangeSelectionActive) return;
                      setHoveredIndex(index);
                      sync?.onActiveKeyChange(datum.key);
                      referenceProps.onPointerEnter(event);
                      if (!areaVariant) findNearestSeries(event, index);
                    }}
                    onPointerMove={(event) => {
                      if (rangeSelectionActive) return;
                      setHoveredIndex(index);
                      sync?.onActiveKeyChange(datum.key);
                      referenceProps.onPointerMove(event);
                      if (!areaVariant) findNearestSeries(event, index);
                    }}
                    onPointerLeave={() => {
                      if (timeRangeSelection.dragActiveRef.current) return;
                      setHoveredIndex(undefined);
                      setHoveredSeriesId(undefined);
                      onActiveSeriesChange(undefined);
                      sync?.onActiveKeyChange(undefined);
                      referenceProps.onPointerLeave();
                    }}
                  />
                  {values.map(({ item, value }) => {
                    const pointY = yScale(
                      stackedValues[index]?.get(item.id)?.top ?? value,
                    );
                    const focusReferenceProps = getReferenceProps({
                      type: "items",
                      index,
                      heading,
                      anchor: { type: "point", x: currentX, y: pointY },
                      emphasizedItemId: item.id,
                      items: tooltipItems,
                    });
                    return (
                      <circle
                        key={item.id}
                        cx={currentX}
                        cy={pointY}
                        r={6}
                        fill="transparent"
                        pointerEvents="none"
                        tabIndex={0}
                        role="graphics-symbol"
                        aria-label={`${heading}: ${item.label} ${valueFormatter(value)}`}
                        {...focusReferenceProps}
                        onFocus={(event) => {
                          setHoveredIndex(index);
                          setHoveredSeriesId(item.id);
                          if (!hasConfiguredEmphasis)
                            onActiveSeriesChange(item.id);
                          focusReferenceProps.onFocus(event);
                        }}
                        onBlur={() => {
                          setHoveredIndex(undefined);
                          setHoveredSeriesId(undefined);
                          if (!hasConfiguredEmphasis)
                            onActiveSeriesChange(undefined);
                          focusReferenceProps.onBlur();
                        }}
                      />
                    );
                  })}
                </g>
              );
            })}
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
}
