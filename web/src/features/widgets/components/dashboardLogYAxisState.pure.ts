import { type DashboardWidgetChartType } from "@langfuse/shared";
import { supportsLogYAxis } from "../chart-library/supportsLogYAxis.pure";

export type PersistedYScale = "linear" | "log";

/** Card axis from the saved widget setting and an unsaved override. */
export function dashboardLogYAxisState(input: {
  chartType?: DashboardWidgetChartType;
  persisted?: PersistedYScale;
  override?: PersistedYScale | null;
}) {
  const supported = supportsLogYAxis(input.chartType);
  const persisted = input.persisted === "log" ? "log" : "linear";
  const selected = supported ? (input.override ?? persisted) : "linear";
  const log = selected === "log";
  return {
    supported,
    persisted,
    selected,
    yScale: log ? ("symlog" as const) : ("linear" as const),
    menuTitle: log ? "Use linear scale" : "Use log scale",
    showBadge: log,
  };
}
