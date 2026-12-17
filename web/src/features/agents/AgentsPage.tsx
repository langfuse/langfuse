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
  toAbsoluteTimeRange,
  type AbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import {
  DashboardQuerySchedulerProvider,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useAgentAccess } from "./hooks/useAgentAccess";
import { agentNameSnapshotScope } from "./lib/nameSnapshot";
import { AgentGallery } from "./components/AgentGallery";
import { AgentDetail } from "./components/AgentDetail";
import { AgentSplitView } from "./components/AgentSplitView";
import { AgentViewToggle } from "./components/AgentViewToggle";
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
  const [listEmpty, setListEmpty] = useState(false);
  // The card gallery stays reachable for comparison while the list layout is reviewed.
  const query = useRouter().query;
  const cards = query.layout === "cards" && name === undefined;
  const all = name === undefined && !cards;
  // An agent's page has no heading of its own, so the top bar names the way back.
  const backParams = new URLSearchParams();
  for (const key of ["dateRange", "view"]) {
    const value = query[key];
    if (typeof value === "string") backParams.set(key, value);
  }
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
        actionButtonsLeft: all && !listEmpty ? <AgentViewToggle /> : undefined,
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
        key={projectId + ":" + (cards ? "cards" : "list") + ":" + rangeToken}
        projectId={projectId}
        name={name}
        cards={cards}
        scope={agentNameSnapshotScope(userId, projectId, rangeToken)}
        timeRange={timeRange}
        changePeriod={
          canExpandPeriod
            ? () => changeTimeRange({ range: "last30Days" })
            : undefined
        }
        onDateRangeChange={zoomTimeRange}
        onListEmptyChange={setListEmpty}
      />
    </Page>
  );
}

function AgentPeriod({
  projectId,
  name,
  cards,
  scope,
  timeRange,
  changePeriod,
  onDateRangeChange,
  onListEmptyChange,
}: {
  projectId: string;
  name: string | undefined;
  cards: boolean;
  scope: string;
  timeRange: TimeRange;
  changePeriod?: () => void;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
  onListEmptyChange: (empty: boolean) => void;
}) {
  // A relative selection resolves once per mounted period, shared by every request.
  const [range] = useState(() => toAbsoluteTimeRange(timeRange));
  const scheduler = useDashboardQueryScheduler({ maxConcurrent: 3 });
  if (!range)
    return (
      <p className="p-3 text-sm">Select a bounded period to view agents.</p>
    );
  const list = cards ? (
    <AgentGallery
      projectId={projectId}
      scope={scope}
      range={range}
      changePeriod={changePeriod}
    />
  ) : (
    <AgentSplitView
      projectId={projectId}
      scope={scope}
      range={range}
      changePeriod={changePeriod}
      onEmptyChange={onListEmptyChange}
    />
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
        list
      )}
    </DashboardQuerySchedulerProvider>
  );
}
