/**
 * Bar fills for metric strips: a chart fill mixed into the gridline grey.
 * Opaque, so gridlines do not show through the bars.
 */
const dusty = (chartFill: number) =>
  `color-mix(in oklch, hsl(var(--chart-fill-${chartFill})) 55%, hsl(var(--muted-gray)))`;

export const METRIC_STRIP_BAR_COLORS = {
  indigo: dusty(1),
  violet: dusty(4),
  orange: dusty(2),
} as const;
