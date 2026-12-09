/** A fixed-geometry preview; all values are directly matched observations. */
export function AgentSparkline({ values }: { values: number[] }) {
  const maximum = Math.max(1, ...values);
  const points = values.map((value, index) => ({
    x: values.length === 1 ? 80 : 2 + (index / (values.length - 1)) * 156,
    y: 34 - (value / maximum) * 32,
  }));
  const path = points
    .map((point, index) => (index === 0 ? "M" : "L") + point.x + "," + point.y)
    .join(" ");
  return (
    <svg
      viewBox="0 0 160 36"
      preserveAspectRatio="none"
      className="text-primary block h-9 w-full"
      role="img"
      aria-label="Observation activity in the selected period"
    >
      {points.length > 1 && (
        <>
          <path
            d={path + " L158,34 L2,34 Z"}
            fill="currentColor"
            opacity={0.06}
          />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
      {points.length === 1 && (
        <circle cx={80} cy={points[0].y} r={1.5} fill="currentColor" />
      )}
    </svg>
  );
}
