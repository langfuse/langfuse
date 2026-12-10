import { useRouter } from "next/router";
import isEqual from "lodash/isEqual";
import { useQueryParams } from "use-query-params";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { useSidebarFilterStateCore } from "@/src/features/filters/hooks/useSidebarFilterState";
import { getObservationEventsFilterConfig } from "@/src/features/events/config/filter-config";
import { eventsSearchRegistry } from "@/src/features/events/config/eventsSearchRegistry";
import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import { useFullTextSearch } from "@/src/features/search-bar/hooks/useFullTextSearch";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { chartConditionExclusionReason } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import { agentTimeFilter } from "../hooks/useAgentDiscovery";
import { withAgentRunSearchField } from "../lib/agentSearch";
import { AgentDashboard } from "./AgentDashboard";
import { useAgentRunSummary } from "../hooks/useAgentRunSummary";
import { AGENT_RECORDED_START_FILTER } from "../lib/agentQueries";
import { compactNumberFormatter } from "@/src/utils/numbers";
import {
  AGENT_NAVIGATION_PARAMS,
  CLEAR_AGENT_SELECTION,
} from "../lib/agentNavigation";

const FILTER_CONFIG = getObservationEventsFilterConfig(["topics"]);
const SEARCH_REGISTRY = withAgentRunSearchField(
  eventsSearchRegistry(["topics"]),
);
const AGENT_OMITTED_FILTERS: ["topics"] = ["topics"];

export function AgentDetail({
  projectId,
  name,
  range,
  onDateRangeChange,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
}) {
  const router = useRouter();
  const [, setNavigation] = useQueryParams(AGENT_NAVIGATION_PARAMS);
  const tab =
    router.query.tab === "runs" || router.query.tab === "observations"
      ? router.query.tab
      : "dashboard";
  const changeTab = (next: string) => {
    setNavigation({ ...CLEAR_AGENT_SELECTION, tab: next });
  };
  return (
    <Tabs value={tab} onValueChange={changeTab} layout="fill">
      <div className="shrink-0 px-3">
        <Tabs.List variant="underline" aria-label="Agent views">
          <Tabs.Trigger value="dashboard">Dashboard</Tabs.Trigger>
          <Tabs.Trigger value="runs">Runs</Tabs.Trigger>
          <Tabs.Trigger value="observations">Observations</Tabs.Trigger>
        </Tabs.List>
      </div>
      <Tabs.Content value="dashboard" layout="fill">
        <AgentDashboardTab projectId={projectId} name={name} range={range} />
      </Tabs.Content>
      <Tabs.Content value="runs" layout="fill">
        <AgentRunsTab
          key={name + ":runs"}
          projectId={projectId}
          name={name}
          range={range}
          onDateRangeChange={onDateRangeChange}
        />
      </Tabs.Content>
      <Tabs.Content value="observations" layout="fill">
        <ObservationsEventsTable
          key={name + ":observations"}
          projectId={projectId}
          agentScope={{ name }}
          omittedFilter={AGENT_OMITTED_FILTERS}
          externalDateRange={range}
          onDateRangeChange={onDateRangeChange}
          showAllEnvironments
        />
      </Tabs.Content>
    </Tabs>
  );
}

function AgentRunsTab({
  projectId,
  name,
  range,
  onDateRangeChange,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
}) {
  const core = useSidebarFilterStateCore(FILTER_CONFIG, {
    stateLocation: "urlAndSessionStorage",
    sessionFilterContextId: projectId + ":agent:" + encodeURIComponent(name),
  });
  const search = useFullTextSearch();
  const summary = useAgentRunSummary({
    projectId,
    name,
    range,
    filters: core.filterState,
    searchQuery: search.searchQuery,
    searchType: search.searchType,
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          Agent runs
          <Tooltip label="Recorded starts, plus one inferred run per trace without a recorded start. Trace counts are estimated.">
            {({ getTriggerProps }) => (
              <span
                {...getTriggerProps({ tabIndex: 0 })}
                className="rounded-sm tabular-nums focus-visible:outline-2"
                aria-busy={summary.isPending}
              >
                {summary.data
                  ? "≈ " + compactNumberFormatter(summary.data.total)
                  : "—"}
              </span>
            )}
          </Tooltip>
        </h2>
        {summary.data && (
          <p className="text-muted-foreground text-xs">
            {compactNumberFormatter(summary.data.recordedStarts)} recorded
            starts · ≈ {compactNumberFormatter(summary.data.inferredRuns)}{" "}
            inferred from traces
          </p>
        )}
        {summary.isError && (
          <div className="flex items-center gap-2 text-xs" role="status">
            Run estimate unavailable.
            <Button
              text="Retry"
              variant="ghost"
              size="sm"
              onClick={summary.retry}
            />
          </div>
        )}
        <div className="flex flex-col gap-1 pt-1">
          <h3 className="text-sm font-bold">Recorded starts</h3>
          <p className="text-muted-foreground text-xs">
            Inferred runs contribute to the estimate. Individual inferred rows
            are not available in this pilot.
          </p>
        </div>
      </div>
      <ObservationsEventsTable
        projectId={projectId}
        agentScope={{ name }}
        omittedFilter={AGENT_OMITTED_FILTERS}
        requiredFilterState={AGENT_RECORDED_START_FILTER}
        externalDateRange={range}
        onDateRangeChange={onDateRangeChange}
        showAllEnvironments
      />
    </div>
  );
}

function AgentDashboardTab({
  projectId,
  name,
  range,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
}) {
  const [, setNavigation] = useQueryParams(AGENT_NAVIGATION_PARAMS);
  const core = useSidebarFilterStateCore(FILTER_CONFIG, {
    stateLocation: "urlAndSessionStorage",
    sessionFilterContextId: projectId + ":agent:" + encodeURIComponent(name),
  });
  const search = useFullTextSearch();
  const options = useEventsFilterOptions({
    projectId,
    agentScope: { name },
    startTimeFilter: agentTimeFilter(range),
    refiningFilter: core.filterState,
    lazy: true,
  });
  const unsupported =
    Boolean(search.searchQuery?.trim()) ||
    core.filterState.some(
      (filter) => chartConditionExclusionReason(filter) !== null,
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0">
        <TableSearchBar
          key={name}
          projectId={projectId}
          tableName="observations-events"
          registry={SEARCH_REGISTRY}
          filterState={core.searchBarFilterState}
          setFilterState={core.setFilterState}
          observed={toObservedOptions(
            options.filterOptions,
            options.isFilterOptionsPending,
          )}
          isV4
          search={{
            query: search.searchQuery,
            type: search.searchType,
            setQuery: search.setSearchQuery,
            setType: search.setSearchType,
          }}
          onRequestColumns={options.requestColumns}
          erroredColumns={options.erroredColumns}
          spacing="page"
        />
      </div>
      <AgentDashboard
        projectId={projectId}
        name={name}
        range={range}
        filters={core.filterState}
        searchQuery={search.searchQuery}
        searchType={search.searchType}
        unsupported={unsupported}
        onOpenRows={(tab, extraFilters) => {
          const addedFilters = extraFilters.filter(
            (extra) =>
              !core.filterState.some((filter) => isEqual(filter, extra)),
          );
          if (addedFilters.length > 0)
            core.setFilterState([...core.filterState, ...addedFilters]);
          setNavigation({ ...CLEAR_AGENT_SELECTION, tab });
        }}
      />
    </div>
  );
}
