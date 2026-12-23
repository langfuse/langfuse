import { type DashboardWidgetChartType } from "@langfuse/shared";

export const LOG_Y_AXIS_BADGE = { text: "Log", description: "Log scale" };

export function supportsLogYAxis(
  chartType?: DashboardWidgetChartType,
  normalized = false,
): boolean {
  return (
    !normalized &&
    (chartType === "LINE_TIME_SERIES" ||
      chartType === "AREA_TIME_SERIES" ||
      chartType === "VERTICAL_BAR")
  );
}
