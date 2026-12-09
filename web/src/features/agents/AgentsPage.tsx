import { useEffect, useState } from "react";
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
  toAbsoluteTimeRange,
  type AbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import {
  DashboardQuerySchedulerProvider,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useCanViewAgents } from "./hooks/useCanViewAgents";
import {
  agentNameSnapshotScope,
  clearAgentNameSnapshots,
} from "./lib/nameSnapshot";
import { AgentGallery } from "./components/AgentGallery";
import { AgentDetail } from "./components/AgentDetail";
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
  const canView = useCanViewAgents(projectId);
  const accessPending =
    !router.isReady || !projectId || session.status === "loading";
  // Browser persistence is cleared as soon as resolved access is lost.
  useEffect(() => {
    if (
      session.status === "unauthenticated" ||
      (router.isReady &&
        !!projectId &&
        session.status === "authenticated" &&
        !canView)
    )
      clearAgentNameSnapshots();
  }, [router.isReady, projectId, session.status, canView]);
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
  const changeTimeRange = (next: TimeRange) => {
    setTimeRange(next);
    setNavigation(CLEAR_AGENT_SELECTION);
  };
  const zoomTimeRange = (next: AbsoluteTimeRange) => {
    setTransientTimeRange(next);
    setNavigation(CLEAR_AGENT_SELECTION);
  };
  const rangeToken = rangeToString(timeRange);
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
        title: name ?? "Agents",
        divider: false,
        titleBadges: <FeatureReleaseStatus status="internal" />,
        breadcrumb: name
          ? [
              {
                name: "Agents",
                href:
                  "/project/" +
                  projectId +
                  "/agents?dateRange=" +
                  encodeURIComponent(rangeToken),
              },
              { name },
            ]
          : undefined,
      }}
    >
      <PageHeaderControlsPortal>
        <TimeRangePicker
          timeRange={timeRange}
          onTimeRangeChange={changeTimeRange}
          timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
        />
      </PageHeaderControlsPortal>
      <AgentPeriod
        key={projectId + ":" + (name ?? "gallery") + ":" + rangeToken}
        projectId={projectId}
        name={name}
        scope={agentNameSnapshotScope(userId, projectId, rangeToken)}
        timeRange={timeRange}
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
  scope,
  timeRange,
  changePeriod,
  onDateRangeChange,
}: {
  projectId: string;
  name: string | undefined;
  scope: string;
  timeRange: TimeRange;
  changePeriod?: () => void;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
}) {
  // A relative selection resolves once per mounted period, shared by every request.
  const [range] = useState(() => toAbsoluteTimeRange(timeRange));
  const scheduler = useDashboardQueryScheduler({ maxConcurrent: 3 });
  if (!range)
    return (
      <p className="p-3 text-sm">Select a bounded period to view agents.</p>
    );
  return (
    <DashboardQuerySchedulerProvider store={scheduler}>
      {name === undefined ? (
        <AgentGallery
          projectId={projectId}
          scope={scope}
          range={range}
          changePeriod={changePeriod}
        />
      ) : (
        <AgentDetail
          projectId={projectId}
          name={name}
          range={range}
          onDateRangeChange={onDateRangeChange}
        />
      )}
    </DashboardQuerySchedulerProvider>
  );
}
