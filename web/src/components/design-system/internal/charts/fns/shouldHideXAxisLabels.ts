import { estimateChartLabelWidth } from "./estimateChartLabelWidth";

export const X_AXIS_LABEL_CHARACTER_WIDTH = 7;

export function shouldHideXAxisLabels(
  ticks: { label: string; maxWidth?: number }[],
) {
  return (
    ticks.length > 0 &&
    ticks.every(
      (tick) =>
        tick.maxWidth !== undefined &&
        Math.floor(tick.maxWidth / X_AXIS_LABEL_CHARACTER_WIDTH) <= 1 &&
        estimateChartLabelWidth(tick.label, X_AXIS_LABEL_CHARACTER_WIDTH) >
          X_AXIS_LABEL_CHARACTER_WIDTH,
    )
  );
}
