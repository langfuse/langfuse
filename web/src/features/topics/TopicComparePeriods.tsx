import { useEffect, useId, useRef, useState } from "react";
import { LineChart } from "@/src/components/design-system/charts/LineChart/LineChart";
import { cn } from "@/src/utils/tailwind";

/** Day indexes in the time window, oldest first, both ends included. */
export type DayRange = [number, number];

/** Today plus the 30 days before it. */
export const COMPARE_WINDOW_DAYS = 31;

/** B starts as the last week, A as the week before it. */
export function defaultRanges(windowDays: number): {
  a: DayRange;
  b: DayRange;
} {
  return {
    a: [windowDays - 14, windowDays - 8],
    b: [windowDays - 7, windowDays - 1],
  };
}

const DAY_MS = 86_400_000;
const dayLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});

function dayAt(index: number, windowDays: number, today: number) {
  return dayLabel.format(today - (windowDays - 1 - index) * DAY_MS);
}

function rangeLabel(range: DayRange, windowDays: number, today: number) {
  const [from, to] = range;
  if (from === to) return dayAt(from, windowDays, today);
  return `${dayAt(from, windowDays, today)} to ${dayAt(to, windowDays, today)}`;
}

type Period = "a" | "b";
const PERIODS: Period[] = ["a", "b"];

const PERIOD_COLOR: Record<Period, string> = {
  a: "hsl(var(--chart-4))",
  b: "hsl(var(--chart-2))",
};
const PERIOD_WASH: Record<Period, string> = {
  a: "hsl(var(--chart-4) / 0.16)",
  b: "hsl(var(--chart-2) / 0.16)",
};
/** A one-day period this close to the window's start puts its letter on the right, clear of the axis. */
const POINT_LETTER_FLIP_DAYS = 2;

const TRACES_COLOR = "hsl(var(--muted-foreground) / 0.6)";

type Plot = {
  /** The plot inside the grid lines, from the top one to the bottom one. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** The chart's drawing and its line, to redraw the line in a period's colour. */
  frame: { left: number; top: number; width: number; height: number };
  line: string;
  lineWidth: number;
};

/**
 * Where the chart draws its plot and its line, inside the given element. The chart does not report
 * these, so they are read from what it renders.
 */
function usePlot() {
  const ref = useRef<HTMLDivElement>(null);
  const [plot, setPlot] = useState<Plot | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const target = element.querySelector<SVGRectElement>(
        "svg rect.cursor-crosshair",
      );
      const svg = target?.ownerSVGElement;
      const frame = svg?.parentElement;
      if (!target || !svg || !frame) return;
      const path = [...svg.querySelectorAll("path")].find(
        (candidate) => candidate.getAttribute("stroke") === TRACES_COLOR,
      );
      // Layout sizes, so the popover scaling while it opens does not skew them.
      const area = {
        top: target.y.baseVal.value,
        bottom: target.y.baseVal.value + target.height.baseVal.value,
      };
      const gridLines = [...svg.querySelectorAll("line")]
        .filter(
          (line) =>
            line.y1.baseVal.value === line.y2.baseVal.value &&
            line.y1.baseVal.value >= area.top &&
            line.y1.baseVal.value <= area.bottom,
        )
        .map((line) => line.y1.baseVal.value);
      const hasGrid = gridLines.length > 0;
      const top = hasGrid ? Math.min(...gridLines) : area.top;
      const bottom = hasGrid ? Math.max(...gridLines) : area.bottom;
      const next: Plot = {
        left: frame.offsetLeft + target.x.baseVal.value,
        top: frame.offsetTop + top,
        width: target.width.baseVal.value,
        height: bottom - top,
        frame: {
          left: frame.offsetLeft,
          top: frame.offsetTop,
          width: svg.width.baseVal.value,
          height: svg.height.baseVal.value,
        },
        line: path?.getAttribute("d") ?? "",
        lineWidth: Number(path?.getAttribute("stroke-width") ?? 2),
      };
      setPlot((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    const mutation = new MutationObserver(measure);
    mutation.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, []);
  return { ref, plot };
}

/**
 * Traces per day on the app's line chart, with both periods marked on it. Dragging across the chart
 * redraws the period nearer to the drag.
 */
export function TopicComparePeriods({
  totals,
  rangeA,
  rangeB,
  onRangeA,
  onRangeB,
  today,
}: {
  /** Traces per day in the window, oldest first. */
  totals: number[];
  rangeA: DayRange;
  rangeB: DayRange;
  onRangeA: (range: DayRange) => void;
  onRangeB: (range: DayRange) => void;
  today: number;
}) {
  const { ref, plot } = usePlot();
  const clipId = useId();
  const days = totals.length;
  const startMs = today - (days - 1) * DAY_MS;
  const ranges: Record<Period, DayRange> = { a: rangeA, b: rangeB };
  const data = totals.map((total, index) => ({
    x: new Date(startMs + index * DAY_MS),
    values: { traces: total },
  }));
  const dayIndex = (date: Date) =>
    Math.min(
      days - 1,
      Math.max(0, Math.round((date.getTime() - startMs) / DAY_MS)),
    );
  // A day's point sits at its index; its band reaches half a day to each side.
  const plotX = (index: number) =>
    Math.min(1, Math.max(0, index / Math.max(1, days - 1)));

  return (
    <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {PERIODS.map((period) => (
          <span key={period} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-xs"
              style={{ backgroundColor: PERIOD_COLOR[period] }}
            />
            <span className="font-bold">{period.toUpperCase()}</span>
            <span className="text-muted-foreground whitespace-nowrap tabular-nums">
              {rangeLabel(ranges[period], days, today)}
            </span>
          </span>
        ))}
        <span className="text-muted-foreground ml-auto">Trace count</span>
      </div>
      {/* The chart's own line is 2px; here it is thinner than the period lines. */}
      <div
        ref={ref}
        className="relative h-32 [&_path[fill=none]]:[stroke-width:1.5px]"
      >
        <LineChart
          ariaLabel="Traces per day"
          data={data}
          xAxis={{ type: "time" }}
          series={[
            {
              id: "traces",
              label: "Traces",
              color: TRACES_COLOR,
            },
          ]}
          legend={{ visibility: "hidden" }}
          compactYAxis
          onTimeRangeSelect={({ from, to }) => {
            const next: DayRange = [dayIndex(from), dayIndex(to)];
            const middle = (range: DayRange) => (range[0] + range[1]) / 2;
            const gap = (period: Period) =>
              Math.abs(middle(ranges[period]) - middle(next));
            (gap("a") < gap("b") ? onRangeA : onRangeB)(next);
          }}
        />
        {plot !== null && plot.line !== "" && (
          <svg
            aria-hidden
            className="pointer-events-none absolute"
            width={plot.frame.width}
            height={plot.frame.height}
            style={{ left: plot.frame.left, top: plot.frame.top }}
          >
            {PERIODS.map((period) => {
              const [from, to] = ranges[period];
              if (from === to) return null;
              const left = plotX(from - 0.5);
              const right = plotX(to + 0.5);
              return (
                <g key={period}>
                  <clipPath id={`${clipId}-${period}`}>
                    <rect
                      x={plot.left - plot.frame.left + left * plot.width}
                      y={0}
                      width={(right - left) * plot.width}
                      height={plot.frame.height}
                    />
                  </clipPath>
                  <path
                    d={plot.line}
                    fill="none"
                    stroke={PERIOD_COLOR[period]}
                    strokeWidth={plot.lineWidth}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    clipPath={`url(#${clipId}-${period})`}
                  />
                </g>
              );
            })}
          </svg>
        )}
        {plot &&
          PERIODS.map((period) => {
            const [from, to] = ranges[period];
            // A single day is a point in time: one line, its letter beside it.
            if (from === to) {
              const letterOnRight = from < POINT_LETTER_FLIP_DAYS;
              return (
                <span
                  key={period}
                  aria-hidden
                  className="pointer-events-none absolute w-0.5 -translate-x-1/2"
                  style={{
                    left: plot.left + plotX(from) * plot.width,
                    top: plot.top,
                    height: plot.height,
                    backgroundColor: PERIOD_COLOR[period],
                  }}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 text-xs leading-4 font-bold",
                      letterOnRight ? "left-full ml-1" : "right-full mr-1",
                    )}
                  >
                    {period.toUpperCase()}
                  </span>
                </span>
              );
            }
            const left = plotX(from - 0.5);
            const right = plotX(to + 0.5);
            return (
              <span
                key={period}
                aria-hidden
                className="pointer-events-none absolute border-x"
                style={{
                  left: plot.left + left * plot.width,
                  width: (right - left) * plot.width,
                  top: plot.top,
                  height: plot.height,
                  backgroundColor: PERIOD_WASH[period],
                  borderColor: PERIOD_COLOR[period],
                }}
              >
                <span className="absolute top-0.5 left-1.5 text-xs leading-4 font-bold">
                  {period.toUpperCase()}
                </span>
              </span>
            );
          })}
      </div>
    </div>
  );
}
