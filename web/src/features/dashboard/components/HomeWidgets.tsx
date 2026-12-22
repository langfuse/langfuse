import { useCallback, useMemo } from "react";

import {
  LANGFUSE_HOME_DASHBOARD_DEFINITION,
  LANGFUSE_HOME_DASHBOARD_ID,
} from "@langfuse/shared";

import { DashboardBlocksProvider } from "@/src/features/dashboard-blocks/DashboardBlocksProvider";
import { DashboardWidgetsGrid } from "@/src/features/dashboard-blocks/DashboardWidgetsGrid";
import {
  DashboardQuerySchedulerProvider,
  getDashboardQuerySchedulerMaxConcurrent,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { type DashboardPlacement } from "@/src/features/widgets/components/DashboardGrid";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import {
  rangeToString,
  toAbsoluteTimeRange,
} from "@/src/utils/date-range-utils";

type Pick = {
  key: string;
  fallback?: string;
  fromDashboard?: string;
  /** Grid columns out of 12; the card beside it takes the rest of the row. */
  columns?: number;
};

const PIE_COLUMNS = 4;
const AGENT_DASHBOARD_ID = "cmtdm68000006ad07dzdb73zw";

/**
 * The widgets shown under Home's numbers, by the end of their id. A pick the
 * Home dashboard does not place is a Home-only chart; `fallback` names the
 * dashboard widget shown when that chart cannot be addressed, `fromDashboard`
 * another Langfuse dashboard that owns the chart.
 */
const PICKED_WIDGETS: Pick[] = [
  { key: "model-cost-share", fallback: "model-cost", columns: PIE_COLUMNS },
  { key: "trace-names" },
  { key: "user-cost" },
  { key: "trace-cost" },
  { key: "observation-types", columns: PIE_COLUMNS },
  { key: "cmtdm68000003ad07afj8ag4o", fromDashboard: AGENT_DASHBOARD_ID },
];
const HOME_WIDGET_ID_PREFIX = /^langfuse-chart-home-v\d+-/;
const GRID_COLUMNS = 12;
const WIDGET_ROWS = 4;

/** The picked widgets, two per row; a dashboard without them shows its first four. */
function pickWidgets(widgets: DashboardPlacement[]): DashboardPlacement[] {
  const placed = (key: string) =>
    widgets.find((widget) => widget.id.endsWith(`-${key}`));
  const template = widgets.find(
    (widget) =>
      widget.type === "widget" && HOME_WIDGET_ID_PREFIX.test(widget.id),
  );
  const prefix = template?.id.match(HOME_WIDGET_ID_PREFIX)?.[0];
  const picked = PICKED_WIDGETS.flatMap(
    ({ key, fallback, fromDashboard, columns }) => {
      const widget = fromDashboard ? undefined : placed(key);
      if (widget) return [{ widget, columns }];
      const idPrefix = fromDashboard
        ? `langfuse-chart-${fromDashboard}-`
        : prefix;
      if (template?.type === "widget" && idPrefix) {
        const id = `${idPrefix}${key}`;
        return [{ widget: { ...template, id, widgetId: id }, columns }];
      }
      const fallbackWidget = fallback ? placed(fallback) : undefined;
      return fallbackWidget ? [{ widget: fallbackWidget }] : [];
    },
  );
  const shown: { widget: DashboardPlacement; columns?: number }[] =
    picked.length > 0
      ? picked
      : widgets.slice(0, 4).map((widget) => ({ widget }));
  return shown.map(({ widget, columns }, index) => {
    const neighbour = shown[index % 2 === 0 ? index + 1 : index - 1];
    const width =
      columns ??
      (neighbour?.columns
        ? GRID_COLUMNS - neighbour.columns
        : GRID_COLUMNS / 2);
    return {
      ...widget,
      x: index % 2 === 0 ? 0 : GRID_COLUMNS - width,
      y: Math.floor(index / 2) * WIDGET_ROWS,
      x_size: width,
      y_size: WIDGET_ROWS,
    };
  });
}

/**
 * A few widgets of the project's Home dashboard, for the period picked in the
 * page header. They wait for the read path, like the dashboard itself. A Home
 * dashboard that cannot be read shows the Langfuse one.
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
      pickWidgets(
        (dashboard?.definition ?? LANGFUSE_HOME_DASHBOARD_DEFINITION).widgets,
      ),
    [dashboard?.definition],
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
