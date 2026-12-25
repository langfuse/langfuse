import { useState } from "react";

import { TimeRangePicker } from "@/src/components/date-picker";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { AgentChart } from "@/src/features/agents/components/AgentChart";
import { AgentPanel } from "@/src/features/agents/components/AgentPanel";
import { AgentStatTabs } from "@/src/features/agents/components/AgentStatTabs";
import { AgentStatTabsLineFade } from "@/src/features/agents/components/AgentStatTabsLineFade";
import { changeTone } from "@/src/features/agents/lib/periodChange";
import { resolvePeriodRange } from "@/src/features/agents/lib/periodRange";
import {
  DashboardQuerySchedulerProvider,
  getDashboardQuerySchedulerMaxConcurrent,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useHomeGlance } from "@/src/features/dashboard/hooks/useHomeGlance";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import { useLangfuseV4WriteMode } from "@/src/features/organizations/hooks";
import { DataHistoryNote } from "@/src/features/plan-locks/components/DataHistoryNote/DataHistoryNote";
import {
  useDataHistoryLock,
  usePresetLockedOn,
} from "@/src/features/plan-locks/hooks";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  TIME_RANGES,
  formatDateRange,
  rangeToString,
  type TimeRange,
} from "@/src/utils/date-range-utils";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A relative selection resolves once per period, so every request shares one range. */
function usePeriodRange(period: string, timeRange: TimeRange) {
  const [resolved, setResolved] = useState(() => ({
    period,
    range: resolvePeriodRange(period, timeRange),
  }));
  if (resolved.period === period) return resolved.range;
  const next = { period, range: resolvePeriodRange(period, timeRange) };
  setResolved(next);
  return next.range;
}

/**
 * Home's numbers for the period picked in the page header, as tabs; the
 * picked one is charted under them. Its queries keep to the plan's data
 * history, a few at a time.
 */
export function HomeGlance({ projectId }: { projectId: string }) {
  const { timeRange, setTimeRange } = useDashboardDateRange({
    defaultRelativeAggregation: "last7Days",
  });
  const period = "home:" + projectId + ":" + rangeToString(timeRange);
  const schedulerStore = useDashboardQueryScheduler({
    maxConcurrent: getDashboardQuerySchedulerMaxConcurrent(timeRange),
    resetKey: period,
  });
  return (
    <DashboardQuerySchedulerProvider store={schedulerStore} keepsToPlanHistory>
      <HomeGlancePanel
        projectId={projectId}
        period={period}
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
      />
    </DashboardQuerySchedulerProvider>
  );
}

function HomeGlancePanel({
  projectId,
  period,
  timeRange,
  onTimeRangeChange,
}: {
  projectId: string;
  period: string;
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
}) {
  const range = usePeriodRange(period, timeRange);
  const lookbackLimit = useEntitlementLimit("data-access-days");
  const presetLockedOn = usePresetLockedOn();
  const dataHistoryLock = useDataHistoryLock(range?.from);
  // A legacy deployment writes no events for these numbers to read.
  const readable = useLangfuseV4WriteMode() !== "legacy";
  const metrics = useHomeGlance(
    projectId,
    readable ? range : null,
    lookbackLimit || null,
  );
  const preset = DASHBOARD_AGGREGATION_OPTIONS.find(
    (option) => "range" in timeRange && option === timeRange.range,
  );
  const calendarLabel =
    "from" in timeRange
      ? formatDateRange(timeRange.from, timeRange.to)
      : undefined;
  const periodLabel = preset ? TIME_RANGES[preset].label : calendarLabel;
  const [selected, setSelected] = useState(metrics[0]?.label ?? "");
  const picked = Math.max(
    0,
    metrics.findIndex((metric) => metric.label === selected),
  );
  const metric = metrics[picked];
  const timePicker = (
    <PageHeaderControlsPortal>
      <TimeRangePicker
        timeRange={timeRange}
        onTimeRangeChange={onTimeRangeChange}
        timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
        presetLockedOn={presetLockedOn}
        className="my-0 max-w-full overflow-x-auto"
        disabled={
          lookbackLimit
            ? { before: new Date(Date.now() - lookbackLimit * DAY_MS) }
            : undefined
        }
      />
    </PageHeaderControlsPortal>
  );
  if (!readable) return timePicker;
  return (
    <section
      aria-labelledby="home-glance-title"
      className="flex flex-col gap-3"
    >
      {timePicker}
      <div className="flex items-baseline gap-2 text-sm">
        <h2 id="home-glance-title" className="text-muted-foreground font-bold">
          At a glance
        </h2>
        {periodLabel && (
          <span className="text-foreground-tertiary">{periodLabel}</span>
        )}
      </div>
      {dataHistoryLock && <DataHistoryNote {...dataHistoryLock} />}
      <div className="relative">
        <AgentPanel>
          <AgentStatTabs
            compact
            stats={metrics.map((stat) => ({
              label: stat.label,
              value: stat.value,
              busy: stat.busy,
              change: stat.change
                ? {
                    text: stat.change,
                    tone: changeTone(
                      stat.change,
                      stat.riseIsGood ? "more" : "less",
                    ),
                  }
                : null,
            }))}
            selected={metric?.label ?? ""}
            onSelect={setSelected}
          />
          <div className="h-33 px-4 pt-6 pb-4">
            <div className="relative size-full">
              <div className="absolute inset-0">
                {metric?.chart.data && (
                  <AgentChart
                    key={metric.label}
                    chartType="BAR_TIME_SERIES"
                    data={metric.chart.data}
                    config={{
                      [metric.label]: {
                        color: "hsl(var(--chart-fill-1))",
                      },
                    }}
                    label={metric.label}
                    unit={metric.chart.unit}
                    missingValue="zero"
                  />
                )}
              </div>
            </div>
          </div>
        </AgentPanel>
        <AgentStatTabsLineFade count={metrics.length} picked={picked} />
      </div>
    </section>
  );
}
