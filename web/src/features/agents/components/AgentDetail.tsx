import { useRouter } from "next/router";
import isEqual from "lodash/isEqual";
import { useQueryParams } from "use-query-params";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { useSidebarFilterStateCore } from "@/src/features/filters/hooks/useSidebarFilterState";
import {
  getObservationEventsFilterConfig,
  topicsFilterFacet,
} from "@/src/features/events/config/filter-config";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import { eventsSearchRegistry } from "@/src/features/events/config/eventsSearchRegistry";
import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import { useFullTextSearch } from "@/src/features/search-bar/hooks/useFullTextSearch";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { chartConditionExclusionReason } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import { agentTimeFilter } from "../hooks/useAgentDiscovery";
import { AgentDashboard } from "./AgentDashboard";
import {
  AGENT_NAVIGATION_PARAMS,
  CLEAR_AGENT_SELECTION,
} from "../lib/agentNavigation";

const FILTER_CONFIG = getObservationEventsFilterConfig(["topics"]);
const SEARCH_REGISTRY = eventsSearchRegistry(["topics"]);
const TOPICS_FILTER_CONFIG = {
  ...getObservationEventsFilterConfig(),
  facets: [...getObservationEventsFilterConfig().facets, topicsFilterFacet],
};
const TOPICS_SEARCH_REGISTRY = eventsSearchRegistry([], false, true);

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
        <ObservationsEventsTable
          key={name + ":runs"}
          projectId={projectId}
          agentScope={{ name, kind: "runs" }}
          externalDateRange={range}
          onDateRangeChange={onDateRangeChange}
          showAllEnvironments
        />
      </Tabs.Content>
      <Tabs.Content value="observations" layout="fill">
        <ObservationsEventsTable
          key={name + ":observations"}
          projectId={projectId}
          agentScope={{ name }}
          externalDateRange={range}
          onDateRangeChange={onDateRangeChange}
          showAllEnvironments
        />
      </Tabs.Content>
    </Tabs>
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
  const canViewTopics = useCanViewTopics(projectId);
  const [, setNavigation] = useQueryParams(AGENT_NAVIGATION_PARAMS);
  const core = useSidebarFilterStateCore(
    canViewTopics ? TOPICS_FILTER_CONFIG : FILTER_CONFIG,
    {
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: projectId + ":agent:" + encodeURIComponent(name),
    },
  );
  const search = useFullTextSearch();
  const options = useEventsFilterOptions({
    projectId,
    agentScope: { name },
    startTimeFilter: agentTimeFilter(range),
    refiningFilter: core.filterState,
    lazy: true,
  });
  const unsupported = core.filterState.some(
    (filter) => chartConditionExclusionReason(filter) !== null,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0">
        <TableSearchBar
          key={name}
          projectId={projectId}
          tableName="observations-events"
          registry={canViewTopics ? TOPICS_SEARCH_REGISTRY : SEARCH_REGISTRY}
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
