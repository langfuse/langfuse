"use client";

import { ChartActiveLine } from "@/src/components/design-system/charts/internal/ChartActiveLine.pure";
import type { ReactNode, ComponentProps } from "react";
import { truncateWithSuffix } from "@/src/fns/truncateWithSuffix.pure";

import type { CartesianPlot } from "@/src/components/design-system/charts/internal/CartesianLayout.pure";
import { CartesianLayout, Y_AXIS_LABEL_GAP } from "./CartesianLayout.pure";
import { measureYTickLabelWidth } from "@/src/components/design-system/charts/internal/fns/measureYTickLabelWidth.pure";
import { ChartContainer } from "./ChartContainer.pure";
import { X_AXIS_LABEL_CHARACTER_WIDTH } from "@/src/components/design-system/charts/constants.pure";
import { estimateChartLabelWidth } from "./fns/estimateChartLabelWidth.pure";
import { shouldHideXAxisLabels } from "./fns/shouldHideXAxisLabels.pure";

function ChartGrid({
  yTicks,
  y,
  left,
  top,
  width,
  height,
  categoryBoundaries = false,
}: {
  yTicks: number[];
  y: (value: number) => number;
  left: number;
  top: number;
  width: number;
  height: number;
  categoryBoundaries?: boolean;
}) {
  return (
    <g aria-hidden="true">
      {yTicks.map((tick) => (
        <line
          key={tick}
          x1={left}
          x2={left + width}
          y1={y(tick)}
          y2={y(tick)}
          stroke="hsl(var(--chart-grid))"
        />
      ))}
      {categoryBoundaries
        ? [left, left + width].map((x) => (
            <line
              key={x}
              x1={x}
              x2={x}
              y1={top}
              y2={top + height}
              stroke="hsl(var(--chart-grid))"
            />
          ))
        : null}
    </g>
  );
}

function ChartXAxis({
  ticks,
  activeTick,
  y,
  width,
  showCategoryTicks = false,
  alignment,
}: {
  ticks: AxisTick[];
  activeTick?: { key: string; x: number; label: string };
  y: number;
  width: number;
  showCategoryTicks?: boolean;
  alignment?: AxisAlignment;
}) {
  const visibleLabels = shouldHideXAxisLabels(ticks)
    ? []
    : layoutXAxisLabels({ ticks, activeTick, width, alignment });
  return (
    <g>
      {showCategoryTicks
        ? ticks.map((tick) => (
            <line
              key={`category-tick-${tick.key}`}
              data-category-tick=""
              x1={tick.x}
              x2={tick.x}
              y1={y}
              y2={y + 4}
              stroke="hsl(var(--muted-foreground))"
              aria-hidden="true"
            />
          ))
        : null}
      {visibleLabels.map(({ tick, active, anchor, label, x, textLength }) => (
        <g key={tick.key}>
          <text
            data-x-axis-label=""
            data-active-x-axis-label={active ? "" : undefined}
            x={x}
            y={y + 16}
            textAnchor={active ? "middle" : anchor}
            textLength={textLength}
            lengthAdjust="spacingAndGlyphs"
            fill={
              active ? "hsl(var(--foreground))" : "hsl(var(--muted-foreground))"
            }
            fontSize={12}
            className={active ? "font-bold" : undefined}
          >
            {label}
          </text>
        </g>
      ))}
    </g>
  );
}

const LABEL_GAP = 8;

type AxisTick = {
  key: string;
  x: number;
  label: string;
  maxWidth?: number;
  textAnchor?: "end";
};

type AxisAlignment = "endpoints" | "center";

/**
 * Lays out x-axis labels for SVG rendering and returns them in axis order.
 */
function layoutXAxisLabels({
  ticks,
  activeTick,
  width,
  alignment = "endpoints",
}: {
  ticks: AxisTick[];
  activeTick?: { key: string; x: number; label: string };
  width: number;
  alignment?: AxisAlignment;
}) {
  if (ticks.length === 0 && !activeTick) return [];

  const axisTicks: typeof ticks = activeTick
    ? [...ticks.filter((tick) => tick.key !== activeTick.key), activeTick].sort(
        (left, right) => left.x - right.x,
      )
    : ticks;
  const measuredLabels = measureTickLabels(axisTicks, alignment);
  const baseLabels = selectNonOverlappingLabels(measuredLabels);
  const active = activeTick
    ? measuredLabels.find(({ tick }) => tick.key === activeTick.key)
    : undefined;
  const visibleLabels = active
    ? placeActiveLabel(baseLabels, active, width)
    : baseLabels;

  return visibleLabels
    .sort((left, right) => left.index - right.index)
    .map(({ tick, active, anchor, label, x, fullLabelWidth, labelWidth }) => ({
      tick,
      active,
      anchor,
      label,
      x,
      textLength:
        active && fullLabelWidth > labelWidth ? labelWidth : undefined,
    }));
}

/**
 * Estimates label bounds from the displayed grapheme count and text anchor.
 * Keeps the full label width for use when the tick becomes active.
 */
function measureTickLabels(ticks: AxisTick[], alignment: AxisAlignment) {
  return ticks.map((tick, index) => {
    const anchor = ((): "start" | "middle" | "end" => {
      if (tick.textAnchor) return tick.textAnchor;
      if (alignment !== "endpoints" || ticks.length <= 1) return "middle";
      if (index === 0) return "start";
      if (index === ticks.length - 1) return "end";
      return "middle";
    })();
    const maxCharacters = tick.maxWidth
      ? Math.max(1, Math.floor(tick.maxWidth / X_AXIS_LABEL_CHARACTER_WIDTH))
      : Infinity;
    const label = truncateWithSuffix(tick.label, maxCharacters, {
      suffix: "…",
      limitIncludesSuffix: true,
    });
    const labelWidth = estimateChartLabelWidth(
      label,
      X_AXIS_LABEL_CHARACTER_WIDTH,
    );
    const x = tick.x;
    const leftByAnchor = {
      start: x,
      middle: x - labelWidth / 2,
      end: x - labelWidth,
    };
    return {
      tick,
      index,
      active: false,
      anchor,
      label,
      labelWidth,
      fullLabelWidth:
        label === tick.label
          ? labelWidth
          : estimateChartLabelWidth(tick.label, X_AXIS_LABEL_CHARACTER_WIDTH),
      x,
      left: leftByAnchor[anchor],
    };
  });
}

type MeasuredLabel = ReturnType<typeof measureTickLabels>[number];

/**
 * Greedily keeps labels that clear the minimum gap, giving endpoints priority
 * and considering interior ticks in axis order.
 */
function selectNonOverlappingLabels(labels: MeasuredLabel[]) {
  const lastIndex = labels.length - 1;
  const prioritizedLabels = [...labels].sort((left, right) => {
    const leftEndpoint = left.index === 0 || left.index === lastIndex;
    const rightEndpoint = right.index === 0 || right.index === lastIndex;
    return Number(rightEndpoint) - Number(leftEndpoint);
  });

  const baseLabels: MeasuredLabel[] = [];
  for (const label of prioritizedLabels) {
    const overlaps = baseLabels.some(
      (other) =>
        label.left < other.left + other.labelWidth + LABEL_GAP &&
        label.left + label.labelWidth + LABEL_GAP > other.left,
    );
    if (!overlaps) baseLabels.push(label);
  }

  return baseLabels;
}

/**
 * Centers the full active label as close to its tick as the side insets allow.
 * Removes overlapping labels without filling the vacated slots.
 */
function placeActiveLabel(
  baseLabels: MeasuredLabel[],
  active: MeasuredLabel,
  width: number,
) {
  const edgeInset = 16;
  const labelWidth = Math.min(width - edgeInset * 2, active.fullLabelWidth);
  const halfLabelWidth = labelWidth / 2;
  const x = Math.max(
    edgeInset + halfLabelWidth,
    Math.min(width - edgeInset - halfLabelWidth, active.x),
  );
  const activeLabel = {
    ...active,
    active: true,
    label: active.tick.label,
    labelWidth,
    x,
    left: x - halfLabelWidth,
  };

  return [
    ...baseLabels.filter((label) => {
      if (label.tick.key === activeLabel.tick.key) return false;
      return (
        label.left >= activeLabel.left + labelWidth + LABEL_GAP ||
        label.left + label.labelWidth + LABEL_GAP <= activeLabel.left
      );
    }),
    activeLabel,
  ];
}

function ChartYAxis({
  ticks,
  y,
  left,
  valueFormatter,
}: {
  ticks: number[];
  y: (value: number) => number;
  left: number;
  valueFormatter: (value: number) => string;
}) {
  return ticks.map((tick, index) => {
    let dominantBaseline: "middle" | "text-after-edge" | "text-before-edge" =
      "middle";
    if (index === 0) dominantBaseline = "text-after-edge";
    else if (index === ticks.length - 1) dominantBaseline = "text-before-edge";

    return (
      <text
        key={tick}
        x={left - Y_AXIS_LABEL_GAP}
        y={y(tick)}
        textAnchor="end"
        dominantBaseline={dominantBaseline}
        fill="hsl(var(--muted-foreground))"
        fontSize={12}
      >
        {valueFormatter(tick)}
      </text>
    );
  });
}

function CartesianChartContent({
  width,
  height,
  ariaLabel,
  overflow = "visible",
  plot,
  yTicks,
  y,
  valueFormatter,
  categoryBoundaries = false,
  zeroY,
  xAxis,
  activeX,
  activeLine = "behind",
  children,
}: {
  width: number;
  height: number;
  ariaLabel: string;
  overflow?: "visible" | "hidden";
  plot: CartesianPlot;
  yTicks: number[];
  y: (value: number) => number;
  valueFormatter: (value: number) => string;
  categoryBoundaries?: boolean;
  zeroY?: number;
  xAxis?: {
    ticks: {
      key: string;
      x: number;
      label: string;
      maxWidth?: number;
      textAnchor?: "end";
    }[];
    showCategoryTicks?: boolean;
    alignment?: "endpoints" | "center";
  };
  activeX?: { key: string; x: number; label: string };
  /** "children" leaves the dashed line at the active x to the children, who place it with ChartActiveLine. */
  activeLine?: "behind" | "children";
  children: ReactNode;
}) {
  // D3's tick count is a hint, not a limit. Reserve the endpoint labels first;
  // their inward-facing baselines need more room than centered labels.
  const visibleYTicks = yTicks
    .map((tick, index) => {
      const position = y(tick);
      let top = position - 6;
      if (index === 0) top = position - 12;
      else if (index === yTicks.length - 1) top = position;
      return { tick, index, top, bottom: top + 12 };
    })
    .sort((left, right) => {
      const leftEndpoint = left.index === 0 || left.index === yTicks.length - 1;
      const rightEndpoint =
        right.index === 0 || right.index === yTicks.length - 1;
      return Number(rightEndpoint) - Number(leftEndpoint);
    })
    .reduce<
      Array<{ tick: number; index: number; top: number; bottom: number }>
    >((visible, label) => {
      if (
        visible.some(
          (other) =>
            label.top < other.bottom + 4 && label.bottom + 4 > other.top,
        )
      ) {
        return visible;
      }
      visible.push(label);
      return visible;
    }, [])
    .sort((left, right) => left.index - right.index)
    .map(({ tick }) => tick);

  return (
    <svg
      width={width}
      height={height}
      role="group"
      aria-label={ariaLabel}
      className={
        overflow === "hidden"
          ? "block overflow-hidden select-none"
          : "block overflow-visible select-none"
      }
    >
      <ChartGrid
        yTicks={visibleYTicks}
        y={y}
        left={plot.left}
        top={plot.top}
        width={plot.width}
        height={plot.height}
        categoryBoundaries={categoryBoundaries}
      />
      {zeroY !== undefined ? (
        <line
          data-zero-baseline=""
          x1={plot.left}
          x2={plot.left + plot.width}
          y1={zeroY}
          y2={zeroY}
          stroke="hsl(var(--foreground))"
          strokeWidth={1.5}
          opacity={0.6}
          aria-hidden="true"
        />
      ) : null}
      <ChartYAxis
        ticks={visibleYTicks}
        y={y}
        left={plot.left}
        valueFormatter={valueFormatter}
      />
      {activeX && activeLine === "behind" ? (
        <ChartActiveLine x={activeX.x} plot={plot} />
      ) : null}
      {children}
      {xAxis ? (
        <ChartXAxis
          ticks={xAxis.ticks}
          activeTick={activeX}
          y={plot.top + plot.height}
          width={width}
          showCategoryTicks={xAxis.showCategoryTicks}
          alignment={xAxis.alignment}
        />
      ) : null}
    </svg>
  );
}

export function CartesianChart(
  props:
    | (ComponentProps<typeof CartesianChartContent> & { variant?: "default" })
    | { variant: "loading"; compactYAxis?: boolean; hideXAxisLabels?: boolean },
) {
  if (props.variant !== "loading") return <CartesianChartContent {...props} />;
  return (
    <div aria-hidden="true" className="size-full motion-safe:animate-pulse">
      <ChartContainer>
        {({ width, height }) => (
          <CartesianLayout
            measureYTickLabel={measureYTickLabelWidth}
            width={width}
            height={height}
            showXAxisLabels={!props.hideXAxisLabels}
            compactYAxis={props.compactYAxis}
          >
            {({ measuredPlot: plot, maxYTicks }) => (
              <CartesianChartContent
                width={width}
                height={height}
                ariaLabel=""
                plot={plot}
                yTicks={Array.from({ length: maxYTicks }, (_, tick) => tick)}
                y={(tick) =>
                  plot.top +
                  plot.height -
                  (tick * plot.height) / Math.max(1, maxYTicks - 1)
                }
                valueFormatter={() => "···"}
                xAxis={
                  props.hideXAxisLabels
                    ? undefined
                    : {
                        ticks: [0, 0.5, 1].map((position) => ({
                          key: String(position),
                          x: plot.left + position * plot.width,
                          label: "···",
                        })),
                      }
                }
              >
                <rect
                  x={plot.left}
                  y={plot.top}
                  width={plot.width}
                  height={plot.height}
                  rx={2}
                  className="fill-muted/30"
                />
              </CartesianChartContent>
            )}
          </CartesianLayout>
        )}
      </ChartContainer>
    </div>
  );
}
