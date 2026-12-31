"use client";

import {
  formatSelectionLabel,
  plotXAtTime,
  type TimeExtent,
  type TimeSelection,
} from "@/src/components/design-system/charts/internal/timeRangeSelectionMath.pure";

export function TimeRangeSelectionBand({
  selection,
  extent,
  plot,
}: {
  selection: TimeSelection;
  extent: TimeExtent;
  plot: { left: number; top: number; width: number; height: number };
}) {
  const x0 = plotXAtTime(extent, selection.startMs);
  const x1 = plotXAtTime(extent, selection.endMs);
  const left = Math.min(x0, x1);
  const width = Math.max(1, Math.abs(x1 - x0));
  const label = formatSelectionLabel(selection.startMs, selection.endMs);
  const fullWidth = Math.ceil(label.length * 6.4 + 16);
  const labelWidth = Math.min(plot.width - 8, fullWidth);
  const [firstLine, secondLine] =
    labelWidth < fullWidth ? label.split(" – ") : [label];
  const labelHeight = secondLine ? 36 : 22;
  const labelX = Math.min(
    plot.left + plot.width - labelWidth - 4,
    Math.max(plot.left + 4, left + width / 2 - labelWidth / 2),
  );
  const labelY = plot.top + 6;
  const labelCenterX = labelX + labelWidth / 2;
  return (
    <g pointerEvents="none" data-time-range-selection="">
      <rect
        x={left}
        y={plot.top}
        width={width}
        height={Math.max(0, plot.height)}
        fill="hsl(var(--foreground))"
        fillOpacity={0.08}
      />
      <line
        x1={left}
        x2={left}
        y1={plot.top}
        y2={plot.top + plot.height}
        stroke="hsl(var(--muted-foreground))"
        strokeOpacity={0.55}
        strokeWidth={1}
      />
      <line
        x1={left + width}
        x2={left + width}
        y1={plot.top}
        y2={plot.top + plot.height}
        stroke="hsl(var(--muted-foreground))"
        strokeOpacity={0.55}
        strokeWidth={1}
      />
      <rect
        x={labelX}
        y={labelY}
        width={labelWidth}
        height={labelHeight}
        rx={6}
        fill="hsl(var(--background))"
        stroke="hsl(var(--border))"
      />
      <text
        x={labelCenterX}
        y={labelY + 11.5}
        textAnchor="middle"
        dominantBaseline="middle"
        fill="hsl(var(--muted-foreground))"
        fontSize={11}
      >
        {firstLine}
        {secondLine && (
          <tspan x={labelCenterX} dy={14}>
            {` – ${secondLine}`}
          </tspan>
        )}
      </text>
    </g>
  );
}
