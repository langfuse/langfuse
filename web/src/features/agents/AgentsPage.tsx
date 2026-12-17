import { useState } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { useQueryParams } from "use-query-params";
import Page from "@/src/components/layouts/Page";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { TimeRangePicker } from "@/src/components/date-picker";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  TIME_RANGES,
  rangeToString,
  type AbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import {
  DashboardQuerySchedulerProvider,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useAgentAccess } from "./hooks/useAgentAccess";
import {
  type AgentDiscovery,
  useAgentDiscovery,
} from "./hooks/useAgentDiscovery";
import { agentNameSnapshotScope } from "./lib/nameSnapshot";
import { resolvePeriodRange } from "./lib/periodRange";
import { AgentDetail } from "./components/AgentDetail";
import { AgentGallery } from "./components/AgentGallery";
import {
  AGENT_NAVIGATION_PARAMS,
  CLEAR_AGENT_SELECTION,
} from "./lib/agentNavigation";

export default function AgentsPage() {
  const router = useRouter();
  const session = useSession();
  const projectId =
    typeof router.query.projectId === "string" ? router.query.projectId : "";
  const name =
    typeof router.query.agent === "string" && router.query.agent.length > 0
      ? router.query.agent
      : undefined;
  const canView = useAgentAccess(projectId);
  const accessPending =
    !router.isReady || !projectId || session.status === "loading";
  if (accessPending || !canView)
    return (
      <Page withPadding headerProps={{ title: "Agents", divider: false }}>
        <p role="status" className="text-muted-foreground p-4 text-sm">
          {accessPending && session.status !== "unauthenticated"
            ? "Checking project access…"
            : "Agents requires employee Internal View, v4 and tracing read access."}
        </p>
      </Page>
    );
  return (
    <AgentsWorkspace
      key={projectId + ":" + (session.data?.user?.id ?? "")}
      projectId={projectId}
      name={name}
      userId={session.data?.user?.id ?? ""}
    />
  );
}

/** Stands in for a period without bounds, whose names are never read. */
const NO_PERIOD: AbsoluteTimeRange = { from: new Date(0), to: new Date(0) };

/** A relative selection resolves once per period, shared by every request. */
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

function AgentsWorkspace({
  projectId,
  name,
  userId,
}: {
  projectId: string;
  name: string | undefined;
  userId: string;
}) {
  const { timeRange, setTimeRange } = useDashboardDateRange({
    defaultRelativeAggregation: "last7Days",
  });
  const { setTimeRange: setTransientTimeRange } = useDashboardDateRange({
    persistAsDefault: false,
  });
  const [, setNavigation] = useQueryParams(AGENT_NAVIGATION_PARAMS);
  const query = useRouter().query;
  // An agent's page has no heading of its own, so the top bar names the way back.
  const backParams = new URLSearchParams();
  if (typeof query.dateRange === "string")
    backParams.set("dateRange", query.dateRange);
  const breadcrumb =
    name !== undefined
      ? [
          {
            name: "Agents",
            href: "/project/" + projectId + "/agents?" + backParams.toString(),
          },
          { name },
        ]
      : undefined;
  const changeTimeRange = (next: TimeRange) => {
    setTimeRange(next);
    setNavigation(CLEAR_AGENT_SELECTION);
  };
  const zoomTimeRange = (next: AbsoluteTimeRange) => {
    setTransientTimeRange(next);
    setNavigation(CLEAR_AGENT_SELECTION);
  };
  const rangeToken = rangeToString(timeRange);
  const period = projectId + ":" + rangeToken;
  const range = usePeriodRange(period, timeRange);
  const scope = agentNameSnapshotScope(userId, projectId, rangeToken);
  const discovery = useAgentDiscovery(projectId, scope, range ?? NO_PERIOD, {
    enabled: name === undefined && range !== null,
  });
  const preset = DASHBOARD_AGGREGATION_OPTIONS.find(
    (option) => "range" in timeRange && option === timeRange.range,
  );
  const presetMinutes = preset ? TIME_RANGES[preset].minutes : null;
  const widerMinutes = TIME_RANGES.last30Days.minutes;
  const canExpandPeriod =
    presetMinutes !== null &&
    widerMinutes !== null &&
    presetMinutes < widerMinutes;
  return (
    <Page
      headerProps={{
        title: "Agents",
        divider: false,
        hideTitleRow: name !== undefined,
        breadcrumb,
        titleBadges: <FeatureReleaseStatus status="internal" />,
      }}
    >
      <PageHeaderControlsPortal>
        <TimeRangePicker
          timeRange={timeRange}
          onTimeRangeChange={changeTimeRange}
          timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
          className="my-0 max-w-full overflow-x-auto"
        />
      </PageHeaderControlsPortal>
      <AgentPeriod
        key={period}
        projectId={projectId}
        name={name}
        range={range}
        discovery={discovery}
        changePeriod={
          canExpandPeriod
            ? () => changeTimeRange({ range: "last30Days" })
            : undefined
        }
        onDateRangeChange={zoomTimeRange}
      />
    </Page>
  );
}

function AgentPeriod({
  projectId,
  name,
  range,
  discovery,
  changePeriod,
  onDateRangeChange,
}: {
  projectId: string;
  name: string | undefined;
  range: AbsoluteTimeRange | null;
  /** The list's names for this period. */
  discovery: AgentDiscovery;
  changePeriod?: () => void;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
}) {
  const scheduler = useDashboardQueryScheduler({ maxConcurrent: 3 });
  if (!range)
    return (
      <p className="p-3 text-sm">Select a bounded period to view agents.</p>
    );
  return (
    <DashboardQuerySchedulerProvider store={scheduler}>
      {name !== undefined ? (
        <div className="ph-no-capture flex min-h-0 min-w-0 flex-1 flex-col">
          <AgentDetail
            key={name}
            projectId={projectId}
            name={name}
            range={range}
            onDateRangeChange={onDateRangeChange}
            mark="avatar"
          />
        </div>
      ) : (
        <AgentGallery
          projectId={projectId}
          discovery={discovery}
          range={range}
          changePeriod={changePeriod}
        />
      )}
    </DashboardQuerySchedulerProvider>
  );
}
