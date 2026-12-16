import { useMemo } from "react";
import { chartConditionExclusionReason } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { useQueryParams } from "use-query-params";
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
/** The rows column a pick in the agent's card filters on. */
const PICK_COLUMNS = { model: "providedModelName", tool: "name" } as const;
const SEARCH_REGISTRY = {
  ...eventsSearchRegistry(["topics"]),
  aiFilterPrompt: false,
  searchPlaceholder: "Search",
};
/** Knows the scope fields, so the scope can be drawn; the editable query cannot type them. */
const SCOPE_REGISTRY = withAgentSearchField(SEARCH_REGISTRY);
const AGENT_OMITTED_FILTERS: ["topics"] = ["topics"];
const PAGE_SIZE = 20;
type Rows = "runs" | "observations";

/** Runs are recorded execution starts; observations are everything carrying the agent's name. */
const scopeOf = (rows: Rows, name: string): AgentScope =>
  rows === "runs" ? { name, requireRun: true } : { name };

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
  const [{ tab }, setNavigation] = useQueryParams(AGENT_NAVIGATION_PARAMS);
  const rows = tab === "observations" ? "observations" : "runs";
  const setRows = (next: Rows) =>
    setNavigation({ ...CLEAR_AGENT_SELECTION, tab: next });
  // Kept in the address only, so filters set on the Tracing table never follow the user back here.
  const core = useSidebarFilterStateCore(FILTER_CONFIG, {
    stateLocation: "url",
  });
  const search = useFullTextSearch();
  const scope = scopeOf(rows, name);
  const filters = useMemo(
    () => splitAgentSearchFilters(core.filterState, false).filters,
    [core.filterState],
  );
  const listFilters = useMemo(
    () => [...filters, ...(rows === "runs" ? AGENT_TRACE_ID_FILTER : [])],
    [filters, rows],
  );
  const options = useEventsFilterOptions({
    projectId,
    agentScope: scope,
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
      lockedQuery(
        projectAgentSearchFilters([], name, rows === "runs"),
        SCOPE_REGISTRY,
      ),
    [name, rows],
  );
  // A changed list starts at its first page with no row open.
  const restart = () => setNavigation(CLEAR_AGENT_SELECTION);
  // A model or tool picked in the agent's card is an ordinary filter on the rows.
  const pickedOf = (column: string) => {
    const type = column === PICK_COLUMNS.model ? "GENERATION" : "TOOL";
    if (
      !filters.some(
        (f) =>
          f.column === "type" &&
          f.type === "stringOptions" &&
          f.operator === "any of" &&
          f.value.length === 1 &&
          f.value[0] === type,
      )
    )
      return null;
    const filter = filters.find((entry) => entry.column === column);
    return filter?.type === "stringOptions" &&
      filter.operator === "any of" &&
      filter.value.length === 1
      ? (filter.value[0] ?? null)
      : null;
  };
  const togglePick = (kind: "model" | "tool", value: string) => {
    core.setFilterState(agentDrilldownFilters(filters, kind, value));
    // Models and tools are observations, not recorded starts.
    setRows("observations");
  };
  return (
    <AgentDetailSplit
      context={{
        projectId,
        name,
        range,
        filters,
        searchQuery: search.searchQuery,
        searchType: search.searchType,
        unsupported:
          Boolean(search.searchQuery?.trim()) ||
          filters.some(
            (filter) => chartConditionExclusionReason(filter) !== null,
          ),
      }}
      mark={mark}
      picked={{
        model: pickedOf(PICK_COLUMNS.model),
        tool: pickedOf(PICK_COLUMNS.tool),
      }}
      onPick={togglePick}
    >
      <div className="flex items-center gap-3">
        <Tabs
          value={rows}
          onValueChange={(value) => {
            setRows(value === "observations" ? "observations" : "runs");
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
              core.setFilterState(splitAgentSearchFilters(next, false).filters);
              restart();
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
          text="Open Tracing"
          variant="outline"
          href={agentRowsHref(projectId, scope, range, listFilters, search)}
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
