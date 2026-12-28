import { rangeToString, type TimeRange } from "@/src/utils/date-range-utils";

/** The widget page opened from a dashboard, previewing over that dashboard's range. */
export function dashboardWidgetEditorPath({
  projectId,
  widgetId,
  dashboardId,
  dateRange,
}: {
  projectId: string;
  widgetId: string;
  dashboardId: string;
  dateRange: TimeRange | undefined;
}): string {
  const range = dateRange
    ? `&dateRange=${encodeURIComponent(rangeToString(dateRange))}`
    : "";
  return `/project/${projectId}/widgets/${widgetId}?dashboardId=${dashboardId}${range}`;
}
