import { useMemo } from "react";
import isEqual from "lodash/isEqual";
import { chartConditionExclusionReason } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { useRouter } from "next/router";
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
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import { EventsOutlierStrip } from "@/src/features/events/components/outlier-strip/EventsOutlierStrip";
import { agentTimeFilter } from "../hooks/useAgentDiscovery";
import { AgentDashboard } from "./AgentDashboard";
import { AGENT_TRACE_ID_FILTER } from "../lib/agentQueries";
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
const SEARCH_REGISTRY = withAgentSearchField(eventsSearchRegistry(["topics"]));
const AGENT_OMITTED_FILTERS: ["topics"] = ["topics"];
const PAGE_SIZE = 10;
// Scope chips of the bar that are not stored columns, so they have no observed values to load.
const SCOPE_COLUMNS = new Set(["agentName", "isAgentRun", "requireAgentRun"]);

type Rows = "runs" | "observations";

/** Runs are recorded execution starts; observations are everything carrying the agent's name. */
const scopeOf = (rows: Rows, name: string): AgentScope =>
  rows === "runs" ? { name, requireRun: true } : { name };

/** One agent: its charts, then its runs or observations as a searchable list. */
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
  const unsupported =
    Boolean(search.searchQuery?.trim()) ||
    filters.some((filter) => chartConditionExclusionReason(filter) !== null);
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
  // The bar opens with what the list is already narrowed to: this agent, and recorded starts for runs.
  const shownFilters = useMemo(
    () =>
      projectAgentSearchFilters(
        core.searchBarFilterState,
        name,
        rows === "runs",
      ),
    [core.searchBarFilterState, name, rows],
  );
  // A changed list starts at its first page with no row open.
  const restart = () => setNavigation(CLEAR_AGENT_SELECTION);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="shrink-0">
        <AgentDashboard
          projectId={projectId}
          name={name}
          range={range}
          filters={filters}
          searchQuery={search.searchQuery}
          searchType={search.searchType}
          unsupported={unsupported}
          onOpenRows={(opened, extraFilters) => {
            router.push(
              agentRowsHref(
                projectId,
                scopeOf(opened, name),
                range,
                [
                  ...filters,
                  ...extraFilters.filter(
                    (extra) =>
                      !filters.some((filter) => isEqual(filter, extra)),
                  ),
                ],
                search,
              ),
            );
          }}
        />
      </div>
      <div className="flex shrink-0 flex-col gap-3 px-4 pb-3">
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
                // The page owns the agent; the bar can only switch between runs and observations.
                const split = splitAgentSearchFilters(next);
                core.setFilterState(split.filters);
                setRows(split.requireRun ? "runs" : "observations");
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
                setType: search.setSearchType,
              }}
              onRequestColumns={(columns) => {
                const stored = columns.filter(
                  (column) => !SCOPE_COLUMNS.has(column),
                );
                if (stored.length > 0) options.requestColumns(stored);
              }}
              erroredColumns={options.erroredColumns}
              spacing="flush"
            />
          </div>
          <Button
            text="Open Tracing"
            variant="outline"
            href={agentRowsHref(projectId, scope, range, filters, search)}
          />
        </div>
        <div className="flex flex-col">
          {/* The chart cannot apply free text, so it steps aside for a text search. */}
          {!search.searchQuery?.trim() && (
            <EventsOutlierStrip
              projectId={projectId}
              agentScope={scope}
              filterState={listFilters}
              fromTimestamp={range.from}
              toTimestamp={range.to}
              onSelectRange={onDateRangeChange}
              defaultMode="latency"
            />
          )}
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
      </div>
    </div>
  );
}
