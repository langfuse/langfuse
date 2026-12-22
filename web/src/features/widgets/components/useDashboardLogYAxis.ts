import { useState } from "react";
import { Scale } from "@langfuse/icons";
import { type DashboardWidgetChartType } from "@langfuse/shared";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  dashboardLogYAxisState,
  type PersistedYScale,
} from "./dashboardLogYAxisState.pure";

export const LOG_Y_AXIS_BADGE = { text: "Log", description: "Log scale" };

type LogYAxisMenuItem = NonNullable<DataCardActions["menu"]>[number];

export function useDashboardLogYAxis(
  chartType?: DashboardWidgetChartType,
  persisted?: PersistedYScale,
) {
  const capture = usePostHogClientCapture();
  const [override, setOverride] = useState<PersistedYScale | null>(null);
  const saved = persisted === "log" ? "log" : "linear";
  const supported = dashboardLogYAxisState({
    chartType,
    persisted: saved,
  }).supported;
  const seenKey = `${supported}:${saved}`;
  const [seen, setSeen] = useState(seenKey);
  if (seen !== seenKey) {
    setSeen(seenKey);
    setOverride(null);
  }
  const state = dashboardLogYAxisState({
    chartType,
    persisted: saved,
    override: seen === seenKey ? override : null,
  });
  const menuItem: LogYAxisMenuItem | undefined = state.supported
    ? {
        id: "log-scale",
        type: "item",
        title: state.menuTitle,
        icon: Scale,
        onClick: () => {
          const next = state.selected === "log" ? "linear" : "log";
          setOverride(next === state.persisted ? null : next);
          capture("dashboard:block_interaction", {
            action: "log_y_axis_toggled",
            scale: next,
          });
        },
      }
    : undefined;

  return {
    menuItem,
    yScale: state.yScale,
    badge: state.showBadge ? LOG_Y_AXIS_BADGE : undefined,
  };
}
