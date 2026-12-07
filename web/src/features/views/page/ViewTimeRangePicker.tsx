import { useMemo } from "react";
import { TimeRangePicker } from "@/src/components/date-picker";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  toAbsoluteTimeRange,
} from "@/src/utils/date-range-utils";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The dashboard time range, shared with dashboards through the URL. */
export function useViewTimeRange() {
  const { timeRange, setTimeRange } = useDashboardDateRange();
  const absolute = useMemo(() => {
    const resolved = toAbsoluteTimeRange(timeRange);
    if (resolved) return resolved;
    const to = new Date();
    return { from: new Date(to.getTime() - WEEK_MS), to };
  }, [timeRange]);
  return { timeRange, setTimeRange, absolute };
}

export function ViewTimeRangePicker({
  timeRange,
  setTimeRange,
}: Pick<ReturnType<typeof useViewTimeRange>, "timeRange" | "setTimeRange">) {
  return (
    <PageHeaderControlsPortal>
      <TimeRangePicker
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
        className="my-0 max-w-full overflow-x-auto"
        triggerClassName="px-2"
      />
    </PageHeaderControlsPortal>
  );
}
