import { useState } from "react";
import { type DashboardWidgetChartType } from "@langfuse/shared";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { supportsLogYAxis } from "../chart-library/supportsLogYAxis.pure";

export const LOG_Y_AXIS_BADGE = { text: "Log", description: "Log scale" };

type LogYAxisMenuItem = NonNullable<DataCardActions["menu"]>[number];

export function useDashboardLogYAxis(chartType?: DashboardWidgetChartType) {
  const [enabled, setEnabled] = useState(false);
  const supported = supportsLogYAxis(chartType);
  const active = supported && enabled;
  const menuItem: LogYAxisMenuItem | undefined = supported
    ? {
        id: "log-scale",
        type: "checkbox",
        title: "Log scale",
        checked: active,
        onCheckedChange: setEnabled,
        closeOnCheckedChange: true,
      }
    : undefined;

  return {
    menuItem,
    yScale: active ? ("symlog" as const) : ("linear" as const),
    badge: active ? LOG_Y_AXIS_BADGE : undefined,
  };
}
