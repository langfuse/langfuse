import { useRouter } from "next/router";
import isEqual from "lodash/isEqual";
import { useQueryParams } from "use-query-params";
import { type AbsoluteTimeRange, type FilterState } from "@langfuse/shared";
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
import {
  projectAgentSearchFilters,
  splitAgentSearchFilters,
  withAgentRunSearchField,
} from "../lib/agentSearch";
import { AgentDashboard } from "./AgentDashboard";
import { useAgentRunSummary } from "../hooks/useAgentRunSummary";
import { AGENT_TRACE_ID_FILTER } from "../lib/agentQueries";
import { useAgentFilterSelection } from "../hooks/useAgentFilterSelection";
import { compactNumberFormatter } from "@/src/fns/formatting/compactNumberFormatter.pure";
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
  const selection = useAgentFilterSelection(projectId);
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
          agentScope={{
            name,
            ...(selection.agentScope?.requireRun ? { requireRun: true } : {}),
          }}
          onAgentScopeChange={selection.setAgentScope}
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
    filters: splitAgentSearchFilters(core.filterState).filters,
    searchQuery: search.searchQuery,
    searchType: search.searchType,
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          Recorded starts
          <Tooltip label="Recorded execution starts only. Named observations without a start are not counted as runs.">
            {({ getTriggerProps }) => (
              <span
                {...getTriggerProps({ tabIndex: 0 })}
                className="rounded-sm tabular-nums focus-visible:outline-2"
                aria-busy={summary.isPending}
              >
                {summary.data
                  ? compactNumberFormatter(summary.data.total)
                  : "—"}
              </span>
            )}
          </Tooltip>
        </h2>
        {summary.isError && (
          <div className="flex items-center gap-2 text-xs" role="status">
            Recorded starts unavailable.
            <Button
              text="Retry"
              variant="ghost"
              size="sm"
              onClick={summary.retry}
            />
          </div>
        )}
        <div className="flex flex-col gap-1 pt-1">
          <p className="text-muted-foreground text-xs">
            Inferred runs are not included. Named observations without a start
            are available in Observations.
          </p>
        </div>
      </div>
      <ObservationsEventsTable
        projectId={projectId}
        agentScope={{ name, requireRun: true }}
        requiredFilterState={AGENT_TRACE_ID_FILTER}
        omittedFilter={AGENT_OMITTED_FILTERS}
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
  const selection = useAgentFilterSelection(projectId);
  const filters = splitAgentSearchFilters(core.filterState).filters;
  const agentScope = {
    name,
    ...(selection.agentScope?.requireRun ? { requireRun: true as const } : {}),
  };
  const setFilters = (next: FilterState) => {
    const split = splitAgentSearchFilters(next);
    core.setFilterState(split.filters);
    selection.setAgentScope({
      name,
      ...(split.requireRun ? { requireRun: true } : {}),
    });
  };
  const options = useEventsFilterOptions({
    projectId,
    agentScope,
    startTimeFilter: agentTimeFilter(range),
    refiningFilter: filters,
    lazy: true,
  });
  const unsupported =
    Boolean(search.searchQuery?.trim()) ||
    filters.some((filter) => chartConditionExclusionReason(filter) !== null);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0">
        <TableSearchBar
          key={name}
          projectId={projectId}
          tableName="observations-events"
          registry={SEARCH_REGISTRY}
          filterState={projectAgentSearchFilters(
            core.searchBarFilterState,
            null,
            agentScope.requireRun,
          )}
          setFilterState={setFilters}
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
        requireRun={agentScope.requireRun}
        range={range}
        filters={filters}
        searchQuery={search.searchQuery}
        searchType={search.searchType}
        unsupported={unsupported}
        onOpenRows={(tab, extraFilters) => {
          const addedFilters = extraFilters.filter(
            (extra) => !filters.some((filter) => isEqual(filter, extra)),
          );
          if (addedFilters.length > 0)
            core.setFilterState([...filters, ...addedFilters]);
          setNavigation({ ...CLEAR_AGENT_SELECTION, tab });
        }}
      />
    </div>
  );
}
