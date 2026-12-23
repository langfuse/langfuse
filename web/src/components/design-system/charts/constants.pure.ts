/** Bars, areas and pies read heavier than lines, so they use the calmer fill set. */
export const chartFillColors = [
  "hsl(var(--chart-fill-1))",
  "hsl(var(--chart-fill-2))",
  "hsl(var(--chart-fill-3))",
  "hsl(var(--chart-fill-4))",
  "hsl(var(--chart-fill-5))",
  "hsl(var(--chart-fill-6))",
  "hsl(var(--chart-fill-7))",
  "hsl(var(--chart-fill-8))",
] as const;

export const INACTIVE_CHART_COLOR_STRENGTH = 20;
export const CHART_TRANSITION_DURATION = "150ms";
export const X_AXIS_LABEL_CHARACTER_WIDTH = 7;
/** Bars have square corners. */
export const BAR_RADIUS = 0;
