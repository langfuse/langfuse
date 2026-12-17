import { useMemo } from "react";
import { chartConditionExclusionReason } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { StringParam, useQueryParams } from "use-query-params";
import { type AbsoluteTimeRange, type AgentScope } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { useSidebarFilterStateCore } from "@/src/features/filters/hooks/useSidebarFilterState";
import { getObservationEventsFilterConfig } from "@/src/features/events/config/filter-config";
import { eventsSearchRegistry } from "@/src/features/events/config/eventsSearchRegistry";
import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import { useFullTextSearch } from "@/src/features/search-bar/hooks/useFullTextSearch";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { lockedQuery } from "@/src/features/search-bar/lib/fns/lockedQuery";
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import { agentTimeFilter } from "../hooks/useAgentDiscovery";
import { AgentDetailSplit } from "./AgentDetailSplit";
import {
  AGENT_TRACE_ID_FILTER,
  agentDrilldownFilters,
  agentDashboardFilters,
  agentDrilldownPick,
} from "../lib/agentQueries";
import { agentRowsHref } from "../lib/agentLinks";
import {
  projectAgentSearchFilters,
  splitAgentSearchFilters,
  withAgentSearchField,
} from "../lib/agentSearch";
import {
  AGENT_NAVIGATION_PARAMS,
  CLEAR_AGENT_SELECTION,
} from "../lib/agentNavigation";

const FILTER_CONFIG = getObservationEventsFilterConfig(["topics"]);
const SEARCH_REGISTRY = {
  ...eventsSearchRegistry(["topics"]),
  aiFilterPrompt: false,
  searchPlaceholder: "Search",
};
/** Knows the scope fields, so the scope can be drawn; the editable query cannot type them. */
const SCOPE_REGISTRY = withAgentSearchField(SEARCH_REGISTRY);
const AGENT_OMITTED_FILTERS: ["topics"] = ["topics"];
const PAGE_SIZE = 20;

/** One agent: its card, its numbers with a chart, and its runs or observations as a searchable list. */
export function AgentDetail({
  projectId,
  name,
  range,
  onDateRangeChange,
  mark = null,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
  /** The agent's picture in its card. */
  mark?: "avatar" | "mark" | null;
}) {
  const [{ tab, cardPick }, setNavigation] = useQueryParams({
    ...AGENT_NAVIGATION_PARAMS,
    cardPick: StringParam,
  });
  const rows = tab === "observations" ? "observations" : "runs";
  // Kept in the address only, so filters set on the Tracing table never follow the user back here.
  const core = useSidebarFilterStateCore(FILTER_CONFIG, {
    stateLocation: "url",
  });
  const search = useFullTextSearch();
  const filters = useMemo(
    () => splitAgentSearchFilters(core.filterState, false).filters,
    [core.filterState],
  );
  const dashboardFilters = useMemo(
    () => agentDashboardFilters(filters, cardPick),
    [filters, cardPick],
  );
  const picked = agentDrilldownPick(filters);
  const scope: AgentScope = { name };
  if (rows === "runs") scope.selection = "runs";
  else if (
    (cardPick === "model" || cardPick === "tool") &&
    picked[cardPick] !== null
  )
    scope.selection = "attributed";
  const listFilters = useMemo(
    () => [...filters, ...(rows === "runs" ? AGENT_TRACE_ID_FILTER : [])],
    [filters, rows],
  );
  const options = useEventsFilterOptions({
    projectId,
    agentScope: { name },
    startTimeFilter: agentTimeFilter(range),
    refiningFilter: filters,
    lazy: true,
  });
  // The page and active tab own scope. Only ordinary filters can be edited or cleared.
  const shownFilters = useMemo(
    () => splitAgentSearchFilters(core.searchBarFilterState, false).filters,
    [core.searchBarFilterState],
  );
  // The scope is shown in the bar, locked.
  const scopeQuery = useMemo(
    () =>
      lockedQuery(projectAgentSearchFilters([], name, false), SCOPE_REGISTRY),
    [name],
  );
  // A changed list starts at its first page with no row open.
  const restart = () => setNavigation(CLEAR_AGENT_SELECTION);
  // A model or tool picked in the agent's card is an ordinary filter on the rows.
  const togglePick = (kind: "model" | "tool", value: string) => {
    const next = agentDrilldownFilters(filters, kind, value);
    core.setFilterState(next);
    // Models and tools are observations, not recorded starts.
    setNavigation({
      ...CLEAR_AGENT_SELECTION,
      tab: "observations",
      cardPick: agentDrilldownPick(next)[kind] === null ? undefined : kind,
    });
  };
  return (
    <AgentDetailSplit
      context={{
        projectId,
        name,
        range,
        filters: dashboardFilters,
        searchQuery: search.searchQuery,
        searchType: search.searchType,
        unsupported:
          Boolean(search.searchQuery?.trim()) ||
          dashboardFilters.some(
            (filter) => chartConditionExclusionReason(filter) !== null,
          ),
      }}
      mark={mark}
      picked={picked}
      onPick={togglePick}
    >
      <div className="flex items-center gap-3">
        <Tabs
          value={rows}
          onValueChange={(value) => {
            if (dashboardFilters !== filters)
              core.setFilterState(dashboardFilters);
            setNavigation({
              ...CLEAR_AGENT_SELECTION,
              tab: value === "observations" ? "observations" : "runs",
              cardPick: undefined,
            });
          }}
        >
          <Tabs.List variant="inset" size="md" aria-label="Rows">
            <Tabs.Trigger value="runs" label="Runs" />
            <Tabs.Trigger value="observations" label="Observations" />
          </Tabs.List>
        </Tabs>
        <div className="min-w-0 flex-1">
          <TableSearchBar
            projectId={projectId}
            tableName="observations-events"
            registry={SEARCH_REGISTRY}
            filterState={shownFilters}
            setFilterState={(next) => {
              const ordinary = splitAgentSearchFilters(next, false).filters;
              core.setFilterState(ordinary);
              const retain =
                (cardPick === "model" || cardPick === "tool") &&
                agentDrilldownPick(ordinary)[cardPick] ===
                  agentDrilldownPick(filters)[cardPick];
              setNavigation({
                ...CLEAR_AGENT_SELECTION,
                cardPick: retain ? cardPick : undefined,
              });
            }}
            observed={toObservedOptions(
              options.filterOptions,
              options.isFilterOptionsPending,
            )}
            isV4
            search={{
              query: search.searchQuery,
              type: search.searchType,
              setQuery: (query) => {
                search.setSearchQuery(query);
                restart();
              },
              setType: (type) => {
                search.setSearchType(type);
                restart();
              },
            }}
            onRequestColumns={options.requestColumns}
            erroredColumns={options.erroredColumns}
            locked={scopeQuery}
            spacing="flush"
          />
        </div>
        <Button
          text={
            scope.selection === "attributed"
              ? "All named observations"
              : "Open Tracing"
          }
          variant="outline"
          href={agentRowsHref(
            projectId,
            scope,
            range,
            scope.selection === "attributed" ? dashboardFilters : listFilters,
            search,
          )}
        />
      </div>
      <div className="grid flex-1 grid-cols-1">
        <ObservationsEventsTable
          key={rows}
          projectId={projectId}
          agentScope={scope}
          externalFilterState={listFilters}
          omittedFilter={AGENT_OMITTED_FILTERS}
          externalDateRange={range}
          onDateRangeChange={onDateRangeChange}
          defaultPageSize={PAGE_SIZE}
          showSearchBar={false}
          showToolbar={false}
          showFilterSidebar={false}
          showAllEnvironments
        />
      </div>
    </AgentDetailSplit>
  );
}
