import { line } from "d3-shape";

/** Shares the bar chart's bucket centers and value scale. Nulls break the line. */
export function BarChartLineOverlay({
  values,
  color,
  activeIndex,
  x,
  y,
}: {
  values: (number | null)[];
  color: string;
  activeIndex: number;
  x: (index: number) => number;
  y: (value: number) => number;
}) {
  const path = line<number | null>()
    .defined((value) => value !== null)
    .x((_, index) => x(index))
    .y((value) => y(value!))(values);

  return (
    <g pointerEvents="none" aria-hidden="true">
      <path
        d={path ?? undefined}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {values.map((value, index) => {
        // A value between two gaps spans no segment. Keep its dot visible.
        const isolated = values[index - 1] == null && values[index + 1] == null;
        if (value === null || (index !== activeIndex && !isolated)) return null;
        const cx = x(index);
        return (
          <circle
            key={cx}
            cx={cx}
            cy={y(value)}
            r={3}
            fill={color}
            stroke="hsl(var(--background))"
            strokeWidth={1.5}
          />
        );
      })}
    </g>
  );
}
