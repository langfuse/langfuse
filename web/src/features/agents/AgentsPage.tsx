import { useState } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { useQueryParams } from "use-query-params";
import Page from "@/src/components/layouts/Page";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { TimeRangePicker } from "@/src/components/date-picker";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { useIsMobile } from "@/src/hooks/use-mobile";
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
import { AGENT_SWITCH_KEYS } from "./lib/agentViewSwitches";
import { agentNameSnapshotScope } from "./lib/nameSnapshot";
import { resolvePeriodRange } from "./lib/periodRange";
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
  // Phone widths fold the title row's actions into a menu, so the search stays on the page there.
  const isMobile = useIsMobile();
  const [sortSlot, setSortSlot] = useState<HTMLElement | null>(null);
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  // The card gallery stays reachable for comparison while the list layout is reviewed.
  const query = useRouter().query;
  const cards = query.layout === "cards" && name === undefined;
  const all = name === undefined && !cards;
  const titleRowSearch = all && !isMobile;
  // An agent's page has no heading of its own, so the top bar names the way back.
  const backParams = new URLSearchParams();
  for (const key of ["dateRange", ...AGENT_SWITCH_KEYS]) {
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
  const period =
    projectId + ":" + (cards ? "cards" : "list") + ":" + rangeToken;
  const range = usePeriodRange(period, timeRange);
  const scope = agentNameSnapshotScope(userId, projectId, rangeToken);
  const discovery = useAgentDiscovery(projectId, scope, range ?? NO_PERIOD, {
    enabled: all && range !== null,
  });
  // The switcher lays out a list: it waits for the first names and stays away when there are none.
  const showSwitcher =
    all &&
    (discovery.names.length > 0 ||
      (!discovery.isPending && discovery.failed > 0));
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
        actionButtonsLeft:
          isMobile && showSwitcher ? <AgentViewToggle /> : undefined,
        actionButtonsRight: titleRowSearch ? (
          <div className="flex items-center gap-2">
            <div ref={setSortSlot} className="empty:hidden" />
            {showSwitcher && <AgentViewToggle />}
            <div ref={setSearchSlot} className="w-68 empty:hidden" />
          </div>
        ) : undefined,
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
        cards={cards}
        scope={scope}
        range={range}
        discovery={discovery}
        searchOnPage={isMobile}
        sortSlot={sortSlot}
        searchSlot={searchSlot}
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
  cards,
  scope,
  range,
  discovery,
  searchOnPage,
  sortSlot,
  searchSlot,
  changePeriod,
  onDateRangeChange,
}: {
  projectId: string;
  name: string | undefined;
  cards: boolean;
  scope: string;
  range: AbsoluteTimeRange | null;
  /** The list's names, read by the page so its header can follow them. */
  discovery: AgentDiscovery;
  searchOnPage: boolean;
  sortSlot: HTMLElement | null;
  searchSlot: HTMLElement | null;
  changePeriod?: () => void;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
}) {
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
      discovery={discovery}
      range={range}
      changePeriod={changePeriod}
      searchOnPage={searchOnPage}
      sortSlot={sortSlot}
      searchSlot={searchSlot}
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
