import { type DashboardWidgetChartType } from "@langfuse/shared";

export function supportsLogYAxis(
  chartType?: DashboardWidgetChartType,
  normalized = false,
): boolean {
  return (
    !normalized &&
    (chartType === "LINE_TIME_SERIES" ||
      chartType === "AREA_TIME_SERIES" ||
      chartType === "BAR_TIME_SERIES" ||
      chartType === "VERTICAL_BAR")
  );
}
