/** The dashed vertical line at the hovered or focused x. */
export function ChartActiveLine({
  x,
  plot,
}: {
  x: number;
  plot: { top: number; height: number };
}) {
  return (
    <line
      data-active-reference-line=""
      x1={x}
      x2={x}
      y1={plot.top}
      y2={plot.top + plot.height}
      stroke="hsl(var(--foreground))"
      strokeDasharray="3 3"
      opacity={0.35}
      pointerEvents="none"
    />
  );
}
