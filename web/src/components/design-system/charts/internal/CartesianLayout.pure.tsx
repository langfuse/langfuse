import type { ReactNode } from "react";

export const CARTESIAN_CHART_INSETS = {
  top: 10,
  right: 16,
  bottomWithLabels: 26,
  bottomWithoutLabels: 12,
  minLeft: 64,
  compactMinLeft: 32,
};

const Y_TICK_HEIGHT = 28;
/** Space between the y-axis labels and the plot. */
export const Y_AXIS_LABEL_GAP = 8;

function getCartesianPlotHeight(height: number, showXAxisLabels: boolean) {
  return Math.max(
    0,
    height -
      CARTESIAN_CHART_INSETS.top -
      (showXAxisLabels
        ? CARTESIAN_CHART_INSETS.bottomWithLabels
        : CARTESIAN_CHART_INSETS.bottomWithoutLabels),
  );
}

function getCartesianTickCount(plotHeight: number) {
  return Math.min(5, Math.max(1, Math.floor(plotHeight / Y_TICK_HEIGHT)));
}

/** getMinLeft is the y-axis gutter while the tick labels are unknown. */
function getMinLeft(compactYAxis: boolean) {
  if (compactYAxis) return CARTESIAN_CHART_INSETS.compactMinLeft;
  return CARTESIAN_CHART_INSETS.minLeft;
}

function getCartesianLayout({
  width,
  height,
  showXAxisLabels,
  compactYAxis,
  yTickLabels,
  measureYTickLabel,
}: {
  width: number;
  height: number;
  showXAxisLabels: boolean;
  compactYAxis: boolean;
  yTickLabels: string[];
  measureYTickLabel: (label: string) => number;
}) {
  // The labels start at the chart's left edge and the plot ends at its right edge.
  const left =
    yTickLabels.length > 0
      ? Math.ceil(Math.max(...yTickLabels.map(measureYTickLabel))) +
        Y_AXIS_LABEL_GAP
      : getMinLeft(compactYAxis);
  return {
    left,
    top: CARTESIAN_CHART_INSETS.top,
    width: Math.max(0, width - left),
    height: getCartesianPlotHeight(height, showXAxisLabels),
  };
}

export type CartesianPlot = ReturnType<typeof getCartesianLayout>;

export function CartesianLayout({
  width,
  height,
  showXAxisLabels,
  compactYAxis = false,
  measureYTickLabel,
  children,
}: {
  width: number;
  height: number;
  showXAxisLabels: boolean;
  compactYAxis?: boolean;
  /** The drawn width of a y-axis label. */
  measureYTickLabel: (label: string) => number;
  children: (layout: {
    measuredPlot: CartesianPlot;
    maxYTicks: number;
    plotForTicks: (
      labels: string[],
      options?: { showXAxisLabels: boolean },
    ) => CartesianPlot;
  }) => ReactNode;
}) {
  const measuredPlot = getCartesianLayout({
    width,
    height,
    showXAxisLabels,
    compactYAxis,
    yTickLabels: [],
    measureYTickLabel,
  });
  return children({
    measuredPlot,
    maxYTicks: getCartesianTickCount(measuredPlot.height),
    plotForTicks: (yTickLabels, options) =>
      getCartesianLayout({
        width,
        height,
        showXAxisLabels: options?.showXAxisLabels ?? showXAxisLabels,
        compactYAxis,
        yTickLabels,
        measureYTickLabel,
      }),
  });
}
