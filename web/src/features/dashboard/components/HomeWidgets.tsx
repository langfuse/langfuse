import { useCallback, useMemo } from "react";

import { LANGFUSE_HOME_DASHBOARD_ID } from "@langfuse/shared";

import { DashboardBlocksProvider } from "@/src/features/dashboard-blocks/DashboardBlocksProvider";
import { DashboardWidgetsGrid } from "@/src/features/dashboard-blocks/DashboardWidgetsGrid";
import {
  DashboardQuerySchedulerProvider,
  getDashboardQuerySchedulerMaxConcurrent,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { pickHomeWidgets } from "@/src/features/dashboard/lib/pickHomeWidgets";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import {
  rangeToString,
  toAbsoluteTimeRange,
} from "@/src/utils/date-range-utils";

/**
 * A few widgets of the project's Home dashboard, for the period picked in the
 * page header. They wait for the read path, like the dashboard itself. A Home
 * dashboard that cannot be read shows the Home charts.
 */
export function HomeWidgets({ projectId }: { projectId: string }) {
  const { readPath } = useReadPath();
  const { timeRange, setTimeRange } = useDashboardDateRange({
    defaultRelativeAggregation: "last7Days",
  });
  const dateRange = useMemo(
    () => toAbsoluteTimeRange(timeRange) ?? undefined,
    [timeRange],
  );

  const homeDashboard = api.dashboard.getHomeDashboard.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );
  const dashboard = homeDashboard.data?.dashboard ?? null;
  const dashboardId = dashboard?.id ?? LANGFUSE_HOME_DASHBOARD_ID;
  const widgets = useMemo(
    () =>
      pickHomeWidgets(
        dashboard?.definition.widgets ?? [],
        dashboard ? undefined : `langfuse-chart-home-${readPath}-`,
      ),
    [dashboard, readPath],
  );
  const filterState = useMemo(
    () => dashboard?.filters ?? [],
    [dashboard?.filters],
  );

  const schedulerStore = useDashboardQueryScheduler({
    maxConcurrent: getDashboardQuerySchedulerMaxConcurrent(timeRange),
    resetKey: [projectId, dashboardId, readPath, rangeToString(timeRange)].join(
      "|",
    ),
  });
  const getWidgetSchedulerId = useCallback(
    (placementId: string) => `${projectId}:${dashboardId}:${placementId}`,
    [projectId, dashboardId],
  );

  if (readPath === "unknown" || homeDashboard.isPending) {
    return <div className="bg-skeleton h-64 w-full rounded-md" />;
  }

  return (
    <DashboardQuerySchedulerProvider
      store={schedulerStore}
      keepsToPlanHistory
      shouldBucketQueriesByTimeRange={!("from" in timeRange)}
    >
      <DashboardBlocksProvider
        key={`${projectId}:${dashboardId}`}
        projectId={projectId}
        dashboardId={dashboardId}
        canEdit={false}
        readPath={readPath}
        dateRange={dateRange}
        filterState={filterState}
        widgets={widgets}
        dashboardState={{ status: "ready" }}
      >
        <DashboardWidgetsGrid
          onTimeRangeSelect={setTimeRange}
          gridProps={{
            widgets,
            onChange: () => undefined,
            canEdit: false,
            dashboardId,
            projectId,
            readPath,
            dateRange,
            filterState,
            onDeleteWidget: () => undefined,
            dashboardOwner: dashboard?.owner ?? "LANGFUSE",
            getWidgetSchedulerId,
            readOnly: true,
          }}
        />
      </DashboardBlocksProvider>
    </DashboardQuerySchedulerProvider>
  );
}
