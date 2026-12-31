import { agentScopeFromSelection } from "@/src/features/agents/lib/agentScope";
/* eslint-disable no-nested-ternary, @repo/component-file-structure, react/no-unstable-nested-components */
import { eventsSearchRegistry } from "../config/eventsSearchRegistry";
import { withKeyedFieldOptions } from "@/src/features/search-bar/lib/fields";
import { useEventsSearchBar } from "@/src/features/search-bar/hooks/useEventsSearchBar";
import { buildAiContext } from "@/src/features/search-bar/lib/ai-context";
import { AgentNamesProvider } from "@/src/features/agents/components/AgentNamesProvider";
import { AgentSearchBarRow } from "@/src/features/agents/components/AgentSearchBarRow";
import { AgentSidebarControls } from "@/src/features/agents/components/AgentSidebarControls";
import { activeAgentFacetColumns } from "@/src/features/agents/lib/agentSidebarFacets";
import { useCanViewAgents } from "@/src/features/agents/hooks/useCanViewAgents";
import {
  agentChartSearchFieldReason,
  projectAgentSearchFilters,
  splitAgentSearchFilters,
  withAgentSearchField,
} from "@/src/features/agents/lib/agentSearch";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";
import {
  observedScoreNamesFromOptions,
  toObservedOptions,
  withMetadataPathOptions,
} from "@/src/features/search-bar/lib/observed-options";
import { useFullTextSearch } from "@/src/features/search-bar/hooks/useFullTextSearch";

import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { DataTable } from "@/src/components/table/data-table";
import { TRACING_PAGE_SIZE_OPTIONS } from "@/src/components/table/DataTablePagination";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import { DataTableControlsProvider } from "@/src/components/table/data-table-controls";
import { ResizableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import isEqual from "lodash/isEqual";
import { startOfMinute } from "date-fns";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import { buildSidebarFilterSessionContextId } from "@/src/features/filters/lib/persistedSidebarFilterQuery";
import {
  useSidebarFilterPresentation,
  useSidebarFilterStateCore,
  type UseSidebarFilterStateOptions,
} from "@/src/features/filters/hooks/useSidebarFilterState";

import {
  getEventsColumnName,
  getObservationEventsFilterConfig,
  topicsFilterFacet,
  type ObservationEventsOmittableFilterColumn,
} from "../config/filter-config";
import {
  DEFAULT_SIDEBAR_IMPLICIT_ENVIRONMENT_CONFIG,
  type ObservationLevelType,
  type FilterState,
  type OrderByState,
  BatchExportTableName,
  type ObservationType,
  TableViewPresetTableName,
  type TableViewPresetState,
  BatchActionType,
  ActionId,
  RESOURCE_LIMIT_ERROR_MESSAGE,
  type TimeFilter,
  type TracingSearchType,
  type ScoreAggregate,
  type AgentScope,
  type AbsoluteTimeRange,
  getCachedInputCost,
  getCachedInputMetric,
} from "@langfuse/shared";
import { buildEventsTableTracePath } from "@/src/features/events/lib/eventsTablePaths";
import { formatIntervalSeconds } from "@/src/fns/formatting/formatIntervalSeconds.pure";
import { createTagTableColumn } from "@/src/components/design-system/table/columns/createTagTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createDurationTableColumn } from "@/src/components/design-system/table/columns/createDurationTableColumn";
import { createIdTableColumn } from "@/src/components/design-system/table/columns/createIdTableColumn";
import { createLangfuseEntityBadgeTableColumn } from "@/src/components/design-system/table/columns/createLangfuseEntityBadgeTableColumn.pure";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { createTagsTableColumn } from "@/src/components/design-system/table/columns/createTagsTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { type LangfuseColumnDef } from "@/src/components/table/types";

import { cn } from "@/src/utils/tailwind";
import { ObservationLevelTag } from "@/src/components/ObservationLevelTag";

import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import {
  formatObservationCost,
  isObservationCostDisplayable,
} from "@/src/utils/observationCost";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import {
  customRowHeightMenu,
  getRowHeightIOCharLimit,
  isCompactRowHeight,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { useTableDateRange } from "@/src/hooks/useTableDateRange";
import { useLiveTableDateRange } from "@/src/hooks/useLiveTableDateRange";
import {
  isLiveTailTimeSort,
  paginationWindowResetKey,
  usePaginationWindowPin,
} from "@/src/components/table/hooks/usePaginationWindowPin";
import {
  type TableDateRange,
  rangeToString,
} from "@/src/utils/date-range-utils";
import { TableHeaderControls } from "@/src/components/table/TableHeaderControls";
import { TableTimeRangePicker } from "@/src/components/table/TableTimeRangePicker";
import { DataTableRefreshButton } from "@/src/components/table/DataTableRefreshButton";
import { MobileFiltersSheet } from "@/src/features/events/components/MobileFiltersSheet";
import { useIsMobile } from "@/src/hooks/use-mobile";
import { usePeekTableState } from "@/src/components/table/peek/contexts/PeekTableStateProvider";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { BatchExportTableButton } from "@/src/components/BatchExportTableButton";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { BreakdownTooltip } from "@/src/features/traces/components/BreakdownTooltip";
import { InfoIcon, LightbulbIcon } from "@langfuse/icons";
import {
  getMetadataColumnId,
  getMetadataColumnKeys,
  getMetadataColumnValue,
  getShownMetadataKeys,
  withHiddenMetadataColumns,
  withoutHiddenMetadataColumns,
} from "@/src/features/events/lib/metadataColumns";
import { ProvidedModelNameCell } from "@/src/features/models/components/ProvidedModelNameCell";
import {
  type RowSelectionState,
  type VisibilityState,
} from "@tanstack/react-table";
import { TablePeekViewObservationDetail } from "@/src/components/table/peek/TablePeekViewObservationDetail";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import {
  detailPageListKeys,
  useDetailPageLists,
} from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { stepsBetweenTraces } from "@/src/features/navigate-detail-pages/detailNavigationNeighbors";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import {
  demoteViewOnUserFilterEdit,
  type ExplicitFilterStateChange,
} from "@/src/features/events/lib/demoteViewOnUserFilterEdit";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { useSelectAll } from "@/src/features/table/hooks/useSelectAll";
import { TableActionMenu } from "@/src/features/table/components/TableActionMenu";
import type { TableAction } from "@/src/features/table/types";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import { scoreFilters } from "@/src/features/scores/lib/scoreColumns";
import { useScoreColumns } from "@/src/features/scores/hooks/useScoreColumns";
import { useEventsTableData } from "@/src/features/events/hooks/useEventsTableData";
import {
  useAppRootDefault,
  useApplyAppRootFallback,
} from "@/src/features/events/hooks/useAppRootDefault";
import { getAppRootSavedViewComparisonFilters } from "@/src/features/events/lib/appRootDefaultFilterPolicy";
import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import {
  isTopicFilter,
  TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE,
} from "@langfuse/shared/topics";
import { TraceTopicsCell } from "@/src/features/topics/trace/TraceTopicsCell";
import {
  useTopicFilterOptions,
  useTopicStripe,
} from "@/src/features/topics/trace/useTracingTopics";
import { getSafeRedirectPath } from "@/src/utils/redirect";

// Disabled for now because perhaps confusing
// import {
//   useEventsViewMode,
//   type EventsViewMode,
// } from "@/src/features/events/hooks/useEventsViewMode";

// import { EventsViewModeToggle } from "@/src/features/events/components/EventsViewModeToggle";

// import { useObservationCountCheck } from "@/src/features/events/hooks/useObservationCountCheck";
import {
  REFRESH_INTERVALS,
  type RefreshInterval,
} from "@/src/components/table/utils/refresh-intervals";
import { useEffectiveRefreshInterval } from "@/src/components/table/hooks/useEffectiveRefreshInterval";
import useSessionStorage from "@/src/components/useSessionStorage";
import { api } from "@/src/utils/api";
import { RunEvaluationDialog } from "@/src/features/batch-actions/components/RunEvaluationDialog/index";
import {
  formatQueuedEvaluationMessage,
  QueuedEvaluationStatus,
} from "@/src/features/batch-actions/components/QueuedEvaluationStatus";
import { useExperimentLaunchStatus } from "@/src/features/experiments/hooks/useExperimentLaunchStatus";
import { AddObservationsToDatasetDialog } from "@/src/features/batch-actions/components/AddObservationsToDatasetDialog/AddObservationsToDatasetDialog";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import {
  markTraceQueryPendingDeletion,
  markTracesPendingDeletion,
} from "@/src/features/traces/pendingTraceDeletions";
import { usePendingTraceDeletions } from "@/src/features/traces/usePendingTraceDeletions";
import { traceDeleteCandidateFromEventsRow } from "@/src/features/traces/pendingTraceDeletionMatch";
import { MobileFullTextSearch } from "@/src/features/events/components/MobileFullTextSearch";
import { CategoryPresetChips } from "@/src/features/events/components/CategoryPresetChips";
import { useCategoryPresetChipCatalog } from "@/src/features/events/components/useCategoryPresetChipCatalog";
import { TableViewPresetsDrawer } from "@/src/components/table/table-view-presets/components/data-table-view-presets-drawer";
import { EventsChartView } from "@/src/features/chart-view/EventsChartView";
import { ViewModeToggle } from "@/src/features/chart-view/components/ViewModeToggle";
import { useChartViewState } from "@/src/features/chart-view/lib/useChartViewState";
import { EventsOutlierStrip } from "@/src/features/events/components/outlier-strip/EventsOutlierStrip";
import { canApplyOutlierStripFilters } from "@/src/features/events/components/outlier-strip/lib/filterCompatibility";
import {
  chartFacetExclusionReason,
  CHART_SEARCH_QUERY_REASON,
} from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { getEventsTableStatePolicy } from "@/src/features/events/lib/eventsTableStatePolicy";
import {
  useFacetOptionsWithObservedMetadata,
  useObservedMetadataPaths,
  useObservedMetadataRecorder,
} from "@/src/hooks/useObservedMetadata";
import { ConnectedAddTracesToAnnotationQueueDialogController } from "@/src/features/annotation-queues/components/ConnectedAddTracesToAnnotationQueueDialogController";

export type EventsTableRow = {
  // Identity fields
  id: string;
  traceId?: string;
  spanId: string;
  parentSpanId?: string;

  // Time fields
  startTime: Date;
  endTime?: Date;
  completionStartTime?: Date;
  timestamp?: Date;

  // Core properties
  type: ObservationType;
  name?: string;
  environment?: string;
  version?: string;
  release?: string;
  level?: ObservationLevelType;
  statusMessage?: string;

  // User context
  userId?: string;
  sessionId?: string;

  // Model fields
  providedModelName?: string;
  modelId?: string;
  modelParameters?: string;

  // Prompt fields
  promptId?: string;
  promptName?: string;
  promptVersion?: string;

  // Usage and cost
  usage: {
    inputUsage?: number;
    outputUsage?: number;
    totalUsage?: number;
  };
  usageDetails: Record<string, number>;
  totalCost?: number;
  cost: {
    inputCost?: number;
    outputCost?: number;
  };
  costDetails: Record<string, number>;
  usagePricingTierName?: string | null;

  // Performance metrics
  latency?: number;
  timeToFirstToken?: number;

  // Tool fields
  toolDefinitions?: number;
  toolCalls?: number;

  input?: string;
  output?: string;
  metadata?: unknown;

  // Trace fields
  traceTags?: string[];
  traceName?: string;

  // Scores (level-agnostic: observation- and trace-level rolled up together)
  scores: ScoreAggregate;
};

export type EventsTableProps = {
  projectId: string;
  /** Immutable server-owned membership, applied before paging and aggregation. */
  agentScope?: AgentScope;
  /** Backend-native predicates fixed by the embedding surface. */
  requiredFilterState?: FilterState;
  /** Fixed predicates supplied by the owning view, carried through every table read. */
  /** URL-owned selection on the native Tracing page. */
  onAgentScopeChange?: (scope: AgentScope | undefined) => void;
  userId?: string;
  promptName?: string;
  promptVersion?: number;
  skill?: { name: string; version?: number };
  omittedFilter?: ObservationEventsOmittableFilterColumn[];
  showSearchBar?: boolean;
  showToolbar?: boolean;
  showFilterSidebar?: boolean;
  showPeekPanel?: boolean;
  // External control props for embedded preview tables
  externalFilterState?: FilterState;
  externalDateRange?: TableDateRange;
  /** Applies a pulse zoom to the owner of a controlled date range. */
  onDateRangeChange?: (range: AbsoluteTimeRange) => void;
  limitRows?: number;
  /** Rows per page until the user picks another size. */
  defaultPageSize?: number;
  /**
   * When true, render the time-range picker and auto-refresh button in the
   * page header (next to the title) via the header controls slot, instead of
   * inside the table toolbar. Only used when the table is the primary content
   * of a `Page`.
   */
  showControlsInPageHeader?: boolean;
  /** Explicit signal from the Fast Preview/v4 page routes. */
  enableAppRootDefault?: boolean;
  /**
   * Keep an embedded table's filters, search, and saved views independent from
   * the project-wide observations page. The project date range remains shared.
   */
  isolateTableState?: boolean;
  /** showAllEnvironments skips the default exclusion of internal environments */
  showAllEnvironments?: boolean;
  /** Inline error heading shown when the table query fails */
  errorMessage?: string;
};

// Build the start-time filters for an absolute date range (lower bound
// always, upper bound when present). Shared by the live table-rows range and the
// tick-decoupled facet-options range.
const toStartTimeFilterState = (range?: TableDateRange): TimeFilter[] =>
  range
    ? [
        {
          column: "startTime",
          type: "datetime",
          operator: ">=",
          value: range.from,
        },
        ...(range.to
          ? [
              {
                column: "startTime",
                type: "datetime",
                operator: "<=",
                value: range.to,
              } as const,
            ]
          : []),
      ]
    : [];

export default function ObservationsEventsTable({
  projectId,
  agentScope,
  requiredFilterState,
  onAgentScopeChange,
  userId,
  promptName,
  promptVersion,
  skill,
  omittedFilter = [],
  showSearchBar = true,
  showToolbar = true,
  showFilterSidebar = true,
  showPeekPanel = true,
  externalFilterState,
  externalDateRange,
  onDateRangeChange,
  limitRows,
  defaultPageSize = 50,
  showControlsInPageHeader = false,
  enableAppRootDefault = false,
  isolateTableState = false,
  showAllEnvironments = false,
  errorMessage = "Couldn't load observations",
}: EventsTableProps) {
  const peekContext = usePeekTableState();
  const hasBatchExportAccess = useHasProjectAccess({
    projectId,
    scope: "batchExports:create",
  });
  const canViewTopics = useCanViewTopics(projectId);
  const showTopicFilter = canViewTopics;
  const eventsFilterConfig = useMemo(() => {
    // Omitting `topics` without access also drops a topic filter arriving by URL or saved view.
    const config = getObservationEventsFilterConfig(
      showTopicFilter ? omittedFilter : [...omittedFilter, "topics"],
    );
    return showTopicFilter
      ? { ...config, facets: [...config.facets, topicsFilterFacet] }
      : config;
  }, [omittedFilter, showTopicFilter]);
  // Also names the per-facet Topics columns, which session views show too.
  const topicFilterOptions = useTopicFilterOptions(projectId, canViewTopics);

  const { setDetailPageList } = useDetailPageLists();
  const [selectedRows, setSelectedRows] = useState<RowSelectionState>({});
  const urlSearch = useFullTextSearch();
  const [isolatedSearchQuery, setIsolatedSearchQuery] = useState<string | null>(
    null,
  );
  const [isolatedSearchType, setIsolatedSearchType] = useState<
    TracingSearchType[]
  >(["id"]);
  const tableStatePolicy = getEventsTableStatePolicy({
    hideControls: !showToolbar,
    isolateTableState,
    hasParentScope: Boolean(
      peekContext || userId || promptName || promptVersion,
    ),
  });
  const disableSavedViews =
    tableStatePolicy.disableSavedViews || Boolean(agentScope);
  const categoryPresetChipsEnabled = showToolbar && !disableSavedViews;
  const categoryPresetChipCatalog = useCategoryPresetChipCatalog(
    projectId,
    categoryPresetChipsEnabled,
  );
  const searchQuery = tableStatePolicy.useIsolatedSearch
    ? isolatedSearchQuery
    : urlSearch.searchQuery;
  const searchType = tableStatePolicy.useIsolatedSearch
    ? isolatedSearchType
    : urlSearch.searchType;
  const setSearchQuery: (query: string | null) => void =
    tableStatePolicy.useIsolatedSearch
      ? setIsolatedSearchQuery
      : urlSearch.setSearchQuery;
  const setSearchType: (type: TracingSearchType[]) => void =
    tableStatePolicy.useIsolatedSearch
      ? setIsolatedSearchType
      : urlSearch.setSearchType;

  const { selectAll, setSelectAll } = useSelectAll(projectId, "observations");
  const [showRunEvaluationDialog, setShowRunEvaluationDialog] = useState(false);
  const queuedEvaluation = useExperimentLaunchStatus(projectId);
  const [showAddToDatasetDialog, setShowAddToDatasetDialog] = useState(false);

  const [paginationState, setPaginationState] = usePaginationState(
    1,
    defaultPageSize,
  );

  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "observations",
    "s",
  );
  const compactRows = isCompactRowHeight(
    rowHeight,
    rowHeights.mode,
    rowHeights.activeHeightPx,
  );

  const [orderByState, setOrderByState] = useOrderByState({
    column: "startTime",
    order: "DESC",
  });

  const { timeRange, setTimeRange } = useTableDateRange(projectId);

  // Disabled for now because perhaps confusing — replaced by "Is Root Observation"
  // boolean facet in the sidebar (see filter-config.ts).
  //
  // RE-ENABLING THE VIEW MODE TOGGLE:
  // To re-enable, uncomment the code below AND the viewModeFilter, viewModeToggle,
  // auto-switch logic, and imports further down. However, note that the sidebar now
  // has an "Is Root Observation" boolean facet for `isRootObservation`.
  // Having BOTH active would create duplicate/conflicting filters. Pick one:
  //   - Sidebar facet only (current): remove this commented code entirely
  //   - Toolbar toggle only: uncomment this code, remove the boolean facet from
  //     web/src/features/events/config/filter-config.ts, and scope filter options
  //     by the active view mode
  //   - Both: would need deduplication logic to prevent conflicting filters
  //
  // View mode toggle (Trace vs Observation)
  // const { viewMode, setViewMode: setViewModeRaw } =
  //   useEventsViewMode(projectId);
  //
  // const [userExplicitChoice, setUserExplicitChoice] =
  //   useSessionStorage<EventsViewMode | null>(
  //     `eventsViewModeUserChoice-${projectId}`,
  //     null,
  //   );
  //
  // const [autoSwitchedForRange, setAutoSwitchedForRange] = useSessionStorage<
  //   string | null
  // >(`eventsAutoSwitchRange-${projectId}`, null);
  //
  // const isRootObservation = viewMode === "trace" ? true : undefined;
  //
  // const setViewMode = useCallback(
  //   (mode: EventsViewMode) => {
  //     setUserExplicitChoice(mode);
  //     setViewModeRaw(mode);
  //     setPaginationState({ page: 1, limit: 50 });
  //   },
  //   [setUserExplicitChoice, setViewModeRaw, setPaginationState],
  // );

  // for auto data refresh
  const utils = api.useUtils();
  const [rawRefreshInterval, setRawRefreshInterval] =
    useSessionStorage<RefreshInterval>(
      `tableRefreshInterval-events-${projectId}`,
      null,
    );

  // Validate session storage value against allowed intervals
  const allowedValues = REFRESH_INTERVALS.map((i) => i.value);
  const refreshInterval = allowedValues.includes(rawRefreshInterval)
    ? rawRefreshInterval
    : null;
  const setRefreshInterval = useCallback(
    (value: RefreshInterval) => {
      if (allowedValues.includes(value)) {
        setRawRefreshInterval(value);
      }
    },
    [allowedValues, setRawRefreshInterval],
  );
  const effectiveRefreshInterval = useEffectiveRefreshInterval(refreshInterval);

  // When the chart/outlier-strip window (below) last advanced. Truncated to the
  // minute: a to-the-millisecond bound re-keyed the chart query on every tick,
  // and that cold load is what faded the strip out mid-refresh.
  const [chartRefreshedAtMs, setChartRefreshedAt] = useState(() =>
    startOfMinute(new Date()).getTime(),
  );

  // A refresh is invalidation only: rows, counts and facet options share one
  // anchored window (see useLiveTableDateRange), so every refetch reuses its
  // query key and updates in place instead of re-keying into a cold load. The
  // chart runs dashboard.executeQuery, which is invalidated alongside.
  const handleRefresh = useCallback(() => {
    setChartRefreshedAt(startOfMinute(new Date()).getTime());
    Promise.all([
      utils.events.all.invalidate(),
      utils.events.countAll.invalidate(),
      // Invalidate filterOptions too so the "Total ≈ X" count refreshes.
      utils.events.filterOptions.invalidate(),
      utils.dashboard.executeQuery.invalidate(),
    ]);
  }, [utils]);

  useEffect(() => {
    if (!effectiveRefreshInterval) return;
    const id = setInterval(handleRefresh, effectiveRefreshInterval);
    return () => clearInterval(id);
  }, [effectiveRefreshInterval, handleRefresh]);

  const { range: tableDateRange, anchoredTo } =
    useLiveTableDateRange(timeRange);

  const dateRange = externalDateRange ?? tableDateRange;

  // Chart view ("any view is a chart"): URL-driven table↔chart toggle + config.
  // Only offered on the full (non-embedded) events surface, which is already
  // v4-only (the page mounts this table only for v4 users), so v1/legacy users
  // never see it. `chartEnabled` (computed below, once filterState exists) also
  // gates the chart off whenever the table's data can't be faithfully
  // reproduced by the aggregate query — free-text search, or any filter column
  // the query can't model — so the chart never silently disagrees with the
  // table.
  const {
    viewMode: chartViewMode,
    setViewMode: setChartViewMode,
    config: chartConfig,
    setConfig: setChartConfig,
  } = useChartViewState();
  // Unlike the table, the chart and the outlier strip need a CLOSED window. Both
  // ends are derived from the same length: the end is the later of the window's
  // anchor and the last refresh, and the start is measured back from that end —
  // never taken from the table's anchored `from`, which would let the window grow
  // between anchors, or invert once the user picks a range shorter than the time
  // since the last refresh.
  const chartTimeWindow = useMemo(() => {
    if (dateRange?.to) return { from: dateRange.from, to: dateRange.to };
    const anchorMs = anchoredTo?.getTime();
    const fromMs = dateRange?.from.getTime();
    const lengthMs =
      anchorMs !== undefined && fromMs !== undefined
        ? anchorMs - fromMs
        : 24 * 60 * 60 * 1000;
    const endMs = dateRange?.to
      ? dateRange.to.getTime()
      : Math.max(anchorMs ?? 0, chartRefreshedAtMs);

    return { from: new Date(endMs - lengthMs), to: new Date(endMs) };
  }, [dateRange, anchoredTo, chartRefreshedAtMs]);

  // Drill-in writes the clicked bucket as an absolute range. URL-only
  // (pushIn → browser Back restores the outer window) and deliberately NOT
  // persisted as the project's default range — a transient zoom must not
  // become tomorrow's baseline.
  const { setTimeRange: setTimeRangeTransient } = useTableDateRange(projectId, {
    persistAsDefault: false,
  });

  // Facets describe the live window (see facetStartTimeFilter below). Row and
  // count queries freeze both bounds once the reader leaves page 1, so offset
  // paging does not repeat, skip, or recount rows while new ones arrive.
  const {
    range: rowsDateRange,
    pinOnLeavingFirstPage,
    resetPin,
  } = usePaginationWindowPin(
    dateRange,
    limitRows ? 0 : paginationState.page - 1,
    {
      enabled: isLiveTailTimeSort(orderByState, "startTime"),
      resetKey: paginationWindowResetKey({
        orderBy: orderByState,
        pageSize: paginationState.limit,
        timeRange,
        externalRange: externalDateRange,
      }),
    },
  );
  const dateRangeFilter: FilterState = toStartTimeFilterState(rowsDateRange);

  const appRootDefault = useAppRootDefault({
    enabled: enableAppRootDefault && !agentScope,
    projectId,
  });

  // Late-bound view controllers for the demotion callback below: the filter
  // hook (and its onExplicitFilterStateChange) is created before
  // useTableViewManager runs, so reach the controllers through a ref (same
  // pattern as queryFilterRef).
  const viewControllersRef = useRef<Pick<
    ReturnType<typeof useTableViewManager>,
    "selectedViewId" | "handleSetViewId" | "handleUserStateChange"
  > | null>(null);
  const resetSearchBarDraftRef = useRef<
    ((filters: FilterState) => void) | null
  >(null);

  const handleSearchQueryChange = (query: string | null) => {
    viewControllersRef.current?.handleUserStateChange(
      searchQuery ?? "",
      query ?? "",
    );
    setSearchQuery(query);
  };
  const handleSearchTypeChange = (next: TracingSearchType[]) => {
    if (searchQuery?.trim()) {
      viewControllersRef.current?.handleUserStateChange(
        [...searchType].sort(),
        [...next].sort(),
      );
    }
    setSearchType(next);
  };

  const onAppRootExplicitFilterStateChange =
    appRootDefault.onExplicitFilterStateChange;

  // Composes the app-root default policy with the view demotion on user-origin
  // filter edits (LFE-14699).
  const onExplicitFilterStateChange = useCallback(
    (change: ExplicitFilterStateChange) => {
      onAppRootExplicitFilterStateChange(change);
      demoteViewOnUserFilterEdit(change, viewControllersRef.current);
      if (change.origin === "user") {
        // A search-bar blur commits the current filters even when they did
        // not change. That write is still origin "user", so only a real edit
        // or an explicit clear may move the paging window.
        if (
          change.action === "clear" ||
          !isEqual(change.previousFilters, change.nextFilters)
        ) {
          resetPin();
        }
        if (change.action === "clear") {
          resetSearchBarDraftRef.current?.(change.nextFilters);
        }
      }
    },
    [onAppRootExplicitFilterStateChange, resetPin],
  );

  // Grammar search bar: an additional editor that coexists with the facet
  // sidebar, and the two stay in sync. The sidebar's FilterState (+ the table's
  // full-text search) remains the single source of truth — the bar reads from
  // and writes to it. Only the legacy toolbar search field is replaced
  // (full-text search — bare text and content:/input:/output: — goes inline in
  // the bar); the sidebar and time/refresh controls stay.
  const searchBarMode = showSearchBar && !externalFilterState;
  const canViewAgents = useCanViewAgents(projectId);
  const agentSearchEnabled = canViewAgents && Boolean(onAgentScopeChange);
  // The sidebar shows the agent scope wherever the search bar accepts it.
  const agentSidebarEnabled = agentSearchEnabled && searchBarMode;

  // Route-state half of the sidebar filters, ahead of the facet-options query
  // so the same state that scopes the rows can refine the counts (LFE-14489).
  const filterStateOptions: UseSidebarFilterStateOptions = useMemo(() => {
    const baseOptions = {
      implicitDefaultConfig: implicitEnvironmentConfig(showAllEnvironments),
      defaultExplicitFilterState: appRootDefault.defaultExplicitFilterState,
      onExplicitFilterStateChange,
      externallyActiveColumns: agentSidebarEnabled
        ? activeAgentFacetColumns(agentScope)
        : undefined,
    };

    if (peekContext) {
      return {
        ...baseOptions,
        stateLocation: "peekContext",
        context: peekContext,
      };
    }

    if (tableStatePolicy.filterStateLocation === "memory") {
      return {
        ...baseOptions,
        stateLocation: "memory",
      };
    }

    return {
      ...baseOptions,
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: agentScope
        ? `${projectId}:agent:${encodeURIComponent(agentScope.name ?? "")}`
        : buildSidebarFilterSessionContextId(
            projectId,
            userId ? "user" : undefined,
          ),
    };
  }, [
    tableStatePolicy.filterStateLocation,
    agentScope,
    agentSidebarEnabled,
    peekContext,
    projectId,
    userId,
    appRootDefault.defaultExplicitFilterState,
    onExplicitFilterStateChange,
    showAllEnvironments,
  ]);

  const filterCore = useSidebarFilterStateCore(
    eventsFilterConfig,
    filterStateOptions,
  );
  // Older pilot links may store the virtual run selection in `filter`.
  // Absorb it into the request scope before any native filter reaches a read.
  const legacyAgentSelection = splitAgentSearchFilters(
    externalFilterState ?? filterCore.filterState,
    canViewAgents,
  );
  const effectiveAgentScope = agentScope?.selection
    ? agentScope
    : agentScopeFromSelection(
        agentScope?.name ?? legacyAgentSelection.agentName,
        agentScope?.requireRun === true ||
          legacyAgentSelection.requireRun === true,
      );

  // Embed scoping (user detail tabs, prompt linked generations): these
  // conditions bound the row query, so they refine the facet counts too.
  const embedScopeFilterState: FilterState = useMemo(
    () => [
      ...(requiredFilterState ?? []),
      ...(userId
        ? [
            {
              column: "User ID",
              type: "string" as const,
              operator: "=" as const,
              value: userId,
            },
          ]
        : []),
      ...(skill
        ? [
            {
              column:
                skill.version === undefined ? "skillNames" : "skillVersions",
              type: "arrayOptions" as const,
              operator: "any of" as const,
              value: [
                skill.version === undefined
                  ? skill.name
                  : `${skill.name}@${skill.version}`,
              ],
            },
          ]
        : []),
      ...(promptName
        ? [
            {
              column: "promptName",
              type: "string" as const,
              operator: "=" as const,
              value: promptName,
            },
          ]
        : []),
      ...(promptVersion
        ? [
            {
              column: "promptVersion",
              type: "number" as const,
              operator: "=" as const,
              value: promptVersion,
            },
          ]
        : []),
    ],
    [userId, promptName, promptVersion, skill, requiredFilterState],
  );

  const facetRefiningFilter = useMemo(
    () =>
      externalFilterState
        ? splitAgentSearchFilters(externalFilterState).filters
        : legacyAgentSelection.filters.concat(embedScopeFilterState),
    [externalFilterState, legacyAgentSelection.filters, embedScopeFilterState],
  );
  // Same anchored window as the rows: the facets no longer need a tick-decoupled
  // range to survive an auto refresh, because the window itself no longer moves
  // tick to tick.
  const facetStartTimeFilter = useMemo(
    () => toStartTimeFilterState(dateRange),
    [dateRange],
  );

  // Fetch filter options. Lazy: start with the eagerly-visible facets and load
  // the rest (high-cardinality userId/sessionId, model/prompt/score facets) only
  // when a sidebar section is opened or a field is typed into the search bar.
  const {
    filterOptions,
    isFilterOptionsPending,
    approxTotalCount,
    isApproxTotalCountLoading,
    approxTotalCountIsPartialScope,
    erroredColumns,
    retryingColumns,
    retryColumn,
    loadingColumns,
    requestColumns,
  } = useEventsFilterOptions({
    projectId,
    agentScope: effectiveAgentScope?.selection
      ? { name: effectiveAgentScope.name }
      : effectiveAgentScope,
    startTimeFilter: facetStartTimeFilter,
    refiningFilter: facetRefiningFilter,
    // The name-only facet scan cannot count derived rows. Their list already fetches an exact count.
    includeApproxCount: !limitRows && !effectiveAgentScope?.selection,
    lazy: true,
    silence422: true,
  });

  // Partial scope (over-counts) when the server dropped filters (input/output/comment) or a full-text search is active.
  const approxTotalCountIsPartial =
    approxTotalCountIsPartialScope ||
    Boolean(searchQuery && searchQuery.trim().length > 0);

  // The sidebar's Metadata facet suggests the same observed keys/values the
  // search bar does — one store, one projection (LFE-11030).
  const observedFacetOptions = useFacetOptionsWithObservedMetadata(
    projectId,
    filterOptions,
  );
  const facetOptions = useMemo(
    () => ({ ...observedFacetOptions, topics: topicFilterOptions }),
    [observedFacetOptions, topicFilterOptions],
  );

  const queryFilter = useSidebarFilterPresentation(
    filterCore,
    eventsFilterConfig,
    facetOptions,
    {
      loading: isFilterOptionsPending,
      loadingColumns,
      erroredColumns,
      retryingColumns,
      onRetryColumn: retryColumn,
      // v4 fast-mode surface — drives `isV4` on filters:* analytics (LFE-10781).
      isV4: true,
    },
  );
  const projectFiltersForSearchBar = queryFilter.projectFiltersForSearchBar;

  // Lazy filter-options: load a facet's values when its sidebar section is
  // expanded (also covers active filters, which auto-expand on mount). The
  // request set only grows, so re-collapsing never re-fetches.
  useEffect(() => {
    requestColumns(queryFilter.expanded);
  }, [queryFilter.expanded, requestColumns]);

  const searchRegistry = useMemo(() => {
    const base = eventsSearchRegistry(
      [
        ...(eventsFilterConfig.omittedFilterColumns ?? []),
        ...(userId ? ["userId"] : []),
        ...(promptName ? ["promptName"] : []),
        ...(promptVersion ? ["promptVersion"] : []),
      ],
      tableStatePolicy.useHostSearchScopes,
      showTopicFilter,
    );
    const registry =
      showTopicFilter && topicFilterOptions
        ? withKeyedFieldOptions(base, "topics", topicFilterOptions)
        : base;
    return agentSearchEnabled ? withAgentSearchField(registry) : registry;
  }, [
    eventsFilterConfig.omittedFilterColumns,
    userId,
    promptName,
    promptVersion,
    tableStatePolicy.useHostSearchScopes,
    showTopicFilter,
    topicFilterOptions,
    agentSearchEnabled,
  ]);
  const sidebarAiFiltersEnabled =
    !agentSearchEnabled && (!searchBarMode || !searchRegistry.aiFilterPrompt);

  // Create ref-based wrapper to avoid stale closure when queryFilter updates
  const queryFilterRef = useRef(queryFilter);
  queryFilterRef.current = queryFilter;

  const setFiltersWrapper = useCallback(
    (filters: FilterState) =>
      queryFilterRef.current?.setFilterState(filters, { origin: "user" }),
    [],
  );
  // The bar projects the host's scope as a virtual field. Only ordinary
  // filters enter the sidebar/backend FilterState; the URL owns the agent.
  const setSearchBarFilters = (filters: FilterState) => {
    if (!agentSearchEnabled) {
      setFiltersWrapper(filters);
      return;
    }
    const next = splitAgentSearchFilters(filters);
    setFiltersWrapper(next.filters);
    onAgentScopeChange?.(
      agentScopeFromSelection(next.agentName, next.requireRun),
    );
  };
  const projectSearchBarFilters = (filters: FilterState) =>
    agentSearchEnabled
      ? projectAgentSearchFilters(
          filters,
          effectiveAgentScope?.name ?? null,
          effectiveAgentScope?.requireRun,
        )
      : filters;
  const searchBarFilters = useMemo(
    () =>
      agentSearchEnabled
        ? projectAgentSearchFilters(
            queryFilter.searchBarFilterState,
            effectiveAgentScope?.name,
            effectiveAgentScope?.requireRun,
          )
        : queryFilter.searchBarFilterState,
    [
      agentSearchEnabled,
      effectiveAgentScope?.name,
      effectiveAgentScope?.requireRun,
      queryFilter.searchBarFilterState,
    ],
  );
  const setSavedViewFiltersWrapper = useCallback(
    (filters: FilterState) =>
      queryFilterRef.current?.setFilterState(filters, {
        origin: "saved_view",
      }),
    [],
  );

  // Metadata key paths are not server-enumerated: merge the persisted
  // per-project map of paths observed on previously loaded rows (recorded
  // below, once the table data hook provides the rows) into the observed
  // options, so `metadata.` completes with real keys and their types. The
  // sidebar's Metadata facet reads the same map (see facetOptions above).
  const observedMetadataPaths = useObservedMetadataPaths(projectId);

  const observedOptions = useMemo(
    () =>
      withMetadataPathOptions(
        toObservedOptions(
          { ...filterOptions, topics: topicFilterOptions },
          isFilterOptionsPending,
        ),
        observedMetadataPaths,
      ),
    [
      filterOptions,
      topicFilterOptions,
      isFilterOptionsPending,
      observedMetadataPaths,
    ],
  );

  const {
    store: searchBarStore,
    commit: searchBarCommit,
    applyFilters: searchBarApplyFilters,
    hiddenFilters: searchBarHiddenFilters,
    resetDraft: resetSearchBarDraft,
  } = useEventsSearchBar({
    projectId,
    tableName: eventsFilterConfig.tableName,
    enabled: searchBarMode,
    registry: searchRegistry,
    filterState: searchBarFilters,
    searchQuery,
    searchType,
    observed: observedOptions,
    setFilterState: setSearchBarFilters,
    setSearchQuery: handleSearchQueryChange,
    setSearchType: handleSearchTypeChange,
  });
  resetSearchBarDraftRef.current = (filters) => {
    resetSearchBarDraft({
      filters: projectSearchBarFilters(projectFiltersForSearchBar(filters)),
      searchQuery,
      searchType,
    });
  };

  // Non-destructive preview: while a category-chip preset row is hovered or
  // focused, show the query it would apply as the store's preview overlay. The
  // draft is never touched, so ending the preview cannot lose in-progress
  // typing. Clicking still applies for real via applyViewState. No-op outside
  // search-bar mode.
  const previewViewInSearchBar = useCallback(
    (state: TableViewPresetState | null) => {
      if (!searchBarMode) return;
      const { actions } = searchBarStore.getState();
      if (state) {
        actions.setPreview(
          filterStateToQueryText(
            projectFiltersForSearchBar(state.filters),
            {
              searchQuery: state.searchQuery,
              searchType,
            },
            searchRegistry,
          ).text,
        );
      } else {
        actions.clearPreview();
      }
    },
    [
      searchBarMode,
      searchBarStore,
      projectFiltersForSearchBar,
      searchRegistry,
      searchType,
    ],
  );

  // Disabled for now because perhaps confusing
  // const viewModeFilter: FilterState =
  //   viewMode === "trace"
  //     ? [
  //         {
  //           column: "isRootObservation",
  //           type: "boolean",
  //           operator: "=",
  //           value: true,
  //         },
  //       ]
  //     : [];

  // The sidebar's effective filter state is the single source of truth in both
  // modes — the search bar syncs into it, and the facet counts above refine
  // from the same state + embed scoping (LFE-14489).
  const combinedFilterState = splitAgentSearchFilters(
    queryFilter.effectiveFilterState,
  )
    .filters.concat(dateRangeFilter)
    .concat(embedScopeFilterState);

  // Use external filter state if provided, otherwise use combined filter
  // state. Even with an external filter, still apply the date-range bound so
  // callers that pass an externalDateRange (e.g. the eval preview's "last 24
  // hours" window) have it honored for the row query, not just score columns.
  const filterState = externalFilterState
    ? splitAgentSearchFilters(externalFilterState).filters.concat(
        dateRangeFilter,
      )
    : combinedFilterState;

  // Offer the chart on the full (v4) surface — not embedded or user
  // scoped. Unlike the old gate, an unsupported filter no longer HIDES the
  // chart: the chart forwards what it can and the sidebar + search bar mark the
  // rest as "not applied" (see chartFilterExclusions below).
  const chartSurfaceEnabled = showToolbar && !userId && !skill;
  const chartEnabled =
    chartSurfaceEnabled &&
    (!effectiveAgentScope ||
      (!searchQuery?.trim() &&
        canApplyOutlierStripFilters(filterState, false)));

  // Hide the strip where it would silently diverge from the table: prompt-version scope (not forwardable, no "not applied" affordance) or external date/filter pins.
  const outlierStripEnabled =
    chartSurfaceEnabled &&
    (!effectiveAgentScope || !searchQuery?.trim()) &&
    promptVersion === undefined &&
    (!externalDateRange || Boolean(effectiveAgentScope && onDateRangeChange)) &&
    !externalFilterState;

  // The chart is actually on screen (not just enabled). Only then do we mark
  // the filters it can't honour as "not applied", so table mode stays untouched.
  // Both surfaces read the same resolvers (chartFacetExclusionReason /
  // chartSearchFieldReason) — a filter deactivates in the sidebar and its
  // search-bar pill identically.
  const chartActive = chartEnabled && chartViewMode === "chart";
  // Agent charts forward text search through the events query predicate.
  const chartFreeTextIgnored =
    chartActive && Boolean(searchQuery) && !effectiveAgentScope;
  // A facet reads blocked when its column is unsupported OR when it holds a
  // condition the chart drops (a metadata filter outside its keyed shape, a
  // presence check), so the sidebar can never show a filter as applied that the
  // chart query left out.
  const chartBlockedColumnReason = useCallback(
    (column: string) => chartFacetExclusionReason(filterState, column),
    [filterState],
  );

  // Use the custom hook for observations data fetching
  const {
    observations,
    totalCount,
    uniqueTraceCount,
    isTotalCountLoading,
    isTotalCountError,
    hasMore,
    handleAddToAnnotationQueue,
    isFetching,
    isIoPending,
    error: observationsError,
    errorHttpStatus,
    refetch: refetchObservations,
    usedAppRootFallback,
  } = useEventsTableData({
    projectId,
    agentScope: effectiveAgentScope,
    filterState,
    tableDataScope: {
      projectId,
      agentScope: effectiveAgentScope,
      filter: splitAgentSearchFilters(
        externalFilterState ?? queryFilter.effectiveFilterState,
      ).filters.concat(embedScopeFilterState),
      searchQuery,
      searchType,
      timeRange: externalDateRange ?? timeRange,
    },
    paginationState: limitRows
      ? { page: 1, limit: limitRows }
      : paginationState,
    orderByState,
    searchQuery,
    searchType,
    selectedRows,
    selectAll,
    setSelectedRows,
    appRootFallbackEnabled: appRootDefault.isAutoManaged,
    // In chart mode the table is hidden and the chart runs its own aggregate
    // query — don't also run the expensive row + batched-I/O fetches.
    rowsEnabled: !chartActive,
    ioCharLimit: getRowHeightIOCharLimit(
      rowHeight,
      rowHeights.mode,
      rowHeights.activeHeightPx,
    ),
  });

  const showPulseStrip = outlierStripEnabled && !chartActive;
  const topicStripe = useTopicStripe({
    projectId,
    enabled: showTopicFilter && showPulseStrip,
    rows: observations.rows ?? [],
    facetTopics: topicFilterOptions,
    filters: queryFilter.explicitFilterState ?? [],
    onFiltersChange: (filters) => {
      setFiltersWrapper(filters);
      resetSearchBarDraftRef.current?.(filters);
    },
  });

  useApplyAppRootFallback({
    additionalRowsFound: usedAppRootFallback,
    isAutoManaged: appRootDefault.isAutoManaged,
    filters: queryFilter.explicitFilterState,
    searchQuery,
    dateRange,
    setFilterState: queryFilter.setFilterState,
    removeSdkVersionCache: appRootDefault.removeSdkVersionCache,
  });

  // Disabled for now because perhaps confusing
  // === Auto-switch to observation mode when trace view is empty ===
  // (commented out along with view mode toggle)

  // Embedded tables pass their own filters and keep one-row steps.
  const navigateBetweenTraces =
    externalFilterState === undefined && stepsBetweenTraces(filterState);
  useEffect(() => {
    if (observations.status === "success") {
      setDetailPageList(
        detailPageListKeys.events,
        observations?.rows?.map((o) => ({
          id: o?.id,
          params: {
            traceId: o?.traceId || "",
            ...(o?.startTime ? { timestamp: o?.startTime.toISOString() } : {}),
          },
          navigationGroup:
            navigateBetweenTraces && o?.traceId ? o.traceId : undefined,
        })) ?? [],
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observations.status, observations.rows, navigateBetweenTraces]);

  // Record the visible rows' metadata paths into the persisted per-project
  // suggestions map (read above into observedMetadataPaths). Same sampling as
  // the AI context below; runs once per fetch (rows identity). Both the search
  // bar and filter sidebar consume this map. Skip recording when both are
  // hidden: the per-key caps are drop-new-when-full, so a narrow preview's
  // keys would crowd out the ones the project actually browses.
  useObservedMetadataRecorder({
    projectId,
    rows: showSearchBar || showFilterSidebar ? observations.rows : undefined,
  });

  // Project data context for the AI filter prompt: observed values (from
  // filterOptions) + metadata keys sampled from the visible rows + the current
  // result count, so the model maps NL onto real columns/values rather than
  // guessing (e.g. `type:chat`). Reuses already-loaded data; only when the bar
  // is active.
  const aiDataContext = useMemo(() => {
    if (!searchBarMode) return undefined;
    // totalCount is only computed on "select all"; use the loaded/visible row
    // count for the empty-vs-nonempty signal instead.
    return buildAiContext({
      observed: observedOptions,
      sampleMetadata: (observations.rows ?? [])
        .slice(0, 30)
        .map((o) => o.metadata),
      resultCount:
        observations.status === "success"
          ? (observations.rows?.length ?? 0)
          : null,
    });
  }, [searchBarMode, observedOptions, observations.rows, observations.status]);

  // Observed score names by column type for the AI endpoint's score-name
  // guardrail: the server validates/corrects the score keys the model returns
  // against these. Structured (not re-parsed from the flattened dataContext
  // above), and each set stays undefined until its filter-options column has
  // loaded, so an in-flight fetch never makes a real score name look unknown.
  const aiScoreNames = useMemo(
    () =>
      searchBarMode
        ? observedScoreNamesFromOptions(observedOptions)
        : undefined,
    [searchBarMode, observedOptions],
  );

  // Level-agnostic "Scores": one column group covering every score attached to
  // the trace (observation- AND trace-level). The row's `scores` aggregate is
  // rolled up server-side across both levels, so a trace-level score (e.g.
  // CSAT) shows here even on observation rows — matching the level-agnostic
  // score filter (LFE-10596). No separate "Trace Scores" group.
  const { scoreColumns, isLoading: isColumnLoading } =
    useScoreColumns<EventsTableRow>({
      scoreColumnKey: "scores",
      projectId,
      filter: scoreFilters.forTraceScopedAggregates(),
      fromTimestamp: dateRange?.from,
      defaultHidden: true,
    });

  const hasTraceDeletionEntitlement = useHasEntitlement("trace-deletion");

  const { selectActionColumn } = TableSelectionManager<EventsTableRow>({
    projectId,
    tableName: "observations",
    setSelectedRows,
    setSelectAll,
  });

  const traceDeleteMutation = api.traces.deleteMany.useMutation({
    onSettled: () => {
      utils.events.all.invalidate();
      utils.events.countAll.invalidate();
      // Refresh filterOptions so the "Total ≈ X" count updates after a delete.
      utils.events.filterOptions.invalidate();
      utils.traces.all.invalidate();
    },
  });

  const selectedTraceIds = useMemo(() => {
    const visibleObservationsById = new Map(
      (observations.rows ?? []).map((observation) => [
        observation.id,
        observation,
      ]),
    );
    return [
      ...new Set(
        Object.keys(selectedRows)
          .map(
            (observationId) =>
              visibleObservationsById.get(observationId)?.traceId,
          )
          .filter((traceId): traceId is string => Boolean(traceId)),
      ),
    ];
  }, [observations.rows, selectedRows]);

  const handleDeleteTraces = async ({ projectId }: { projectId: string }) => {
    // Select-all deletes are dispatched even if paging or a background
    // refetch drained the visible-page selection to []: the batch path
    // deletes by query server-side and ignores traceIds. Only an id-based
    // delete with nothing resolvable is a no-op.
    if (!selectAll && selectedTraceIds.length === 0) return;

    const { cutoffCreatedAt } = await traceDeleteMutation.mutateAsync({
      projectId,
      traceIds: selectedTraceIds,
      query: {
        filter: filterState,
        orderBy: orderByState,
        searchQuery: searchQuery || undefined,
        searchType,
        // Declare the dispatching surface: these are events-view filters, so
        // the worker must read them from the events table. The server
        // validates the declaration (beta flag or instance preview opt-in).
        useEventsTable: true,
      },
      isBatchAction: selectAll,
    });
    if (selectAll && cutoffCreatedAt) {
      markTraceQueryPendingDeletion(projectId, {
        source: "events",
        filter: filterState,
        searchQuery: searchQuery || undefined,
        searchType,
        cutoffCreatedAt,
      });
    }
    // The loaded page is hidden by id too, which covers queries that cannot
    // be evaluated in the browser.
    const pageTraceIds = [
      ...new Set(
        (observations.rows ?? []).flatMap((observation) =>
          observation.traceId ? [observation.traceId] : [],
        ),
      ),
    ];
    markTracesPendingDeletion(
      projectId,
      selectAll ? pageTraceIds : selectedTraceIds,
    );
    setSelectedRows({});
  };

  // Confirmation counts for "Delete Traces": page selection counts directly;
  // select-all counts resolve lazily ("..." while loading) and the distinct
  // trace count is a ClickHouse `uniq` approximation, hence the "~".
  const selectedVisibleRowCount = (observations.rows ?? []).filter(
    (observation) => selectedRows[observation.id],
  ).length;
  const selectedItemCount = selectAll ? totalCount : selectedVisibleRowCount;
  const itemCountDisplay =
    selectedItemCount !== null
      ? formatNumber(selectedItemCount, { notation: "compact" })
      : "...";
  const selectedUniqueTraceCount = selectAll
    ? uniqueTraceCount
    : selectedTraceIds.length;
  const traceCountDisplay =
    selectedUniqueTraceCount !== null
      ? `${selectAll ? "~" : ""}${formatNumber(selectedUniqueTraceCount, { notation: "compact" })}`
      : "...";

  // Select-all deletes persist the raw filterState into the batch action, but
  // comment filters (commentCount/commentContent) resolve via Postgres at read
  // time and the worker cannot translate them into a ClickHouse query — the
  // server blocks such dispatches, so disable the action up front with a
  // clear reason.
  const hasCommentFilter = filterState.some(
    (f) => f.column === "commentCount" || f.column === "commentContent",
  );

  // Query-based batch jobs cannot resolve topic membership yet; the server rejects them too.
  const hasTopicFilter = filterState.some(isTopicFilter);

  const isSelectAllCountUnavailable = isTotalCountLoading || isTotalCountError;
  const selectAllCountUnavailableReason = (() => {
    if (isTotalCountLoading) {
      return "Counting selected observations.";
    }
    if (isTotalCountError) {
      return "Could not count selected observations. Clear selection and try again.";
    }
    return undefined;
  })();
  const tableActions: TableAction[] = [
    ...(hasTraceDeletionEntitlement
      ? [
          {
            id: ActionId.TraceDelete,
            type: BatchActionType.Delete,
            label: "Delete Traces",
            description: `${itemCountDisplay} ${selectedItemCount === 1 ? "item is" : "items are"} selected, spanning ${traceCountDisplay} unique ${selectedUniqueTraceCount === 1 ? "trace" : "traces"}. A trace is always deleted as a whole — if at least one of its observations is selected, all of its observations are deleted with it. This action cannot be undone. Trace deletion happens asynchronously and may take up to 24 hours.`,
            // Select-all is not gated on the visible-page selection: the
            // batch path deletes by query and ignores traceIds. Page
            // selection needs concrete trace IDs.
            disabled: selectAll
              ? hasCommentFilter || hasTopicFilter
              : selectedTraceIds.length === 0,
            disabledReason: (() => {
              if (selectAll && hasCommentFilter)
                return "Batch deletion does not support comment filters. Remove the comment filter to delete.";
              if (selectAll && hasTopicFilter)
                return TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE;
              return "Selected observations are missing trace IDs.";
            })(),
            // The server keys every trace-delete batch row under the traces
            // table (row id `${projectId}-traces-trace-delete`), whichever
            // view dispatched it — the events-vs-traces read routing travels
            // in the job's config.source, not in the table name. The shared
            // key allows only one active trace deletion per project across
            // the v3 and v4 views, and pointing the in-progress poll at it
            // lets this dialog see a deletion started from either view. This
            // must stay Traces at least as long as the v3 view exists.
            tableName: BatchExportTableName.Traces,
            accessCheck: {
              scope: "traces:delete",
              entitlement: "trace-deletion",
            },
            execute: handleDeleteTraces,
          } as TableAction,
        ]
      : []),
    {
      id: ActionId.ObservationAddToAnnotationQueue,
      type: BatchActionType.Create,
      label: "Add to Annotation Queue",
      description: `Add ${itemCountDisplay} selected observations to an annotation queue.`,
      customDialog: true,
      disabled: selectAll && hasTopicFilter,
      disabledReason: TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE,
      accessCheck: {
        scope: "annotationQueues:CUD",
      },
    },
    {
      id: ActionId.ObservationAddToDataset,
      type: BatchActionType.Create,
      label: "Add to Dataset",
      description: "Add selected observations to a dataset",
      customDialog: true,
      disabled: hasTopicFilter || isSelectAllCountUnavailable,
      disabledReason: hasTopicFilter
        ? TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE
        : selectAllCountUnavailableReason,
      accessCheck: {
        scope: "datasets:CUD",
      },
    },
    {
      id: ActionId.ObservationBatchEvaluation,
      type: BatchActionType.Create,
      label: "Evaluate",
      description: "Run evaluations on selected observations.",
      customDialog: true,
      icon: <LightbulbIcon size="base" __rawClassName="sm:mr-2" />,
      disabled: hasTopicFilter || isSelectAllCountUnavailable,
      disabledReason: hasTopicFilter
        ? TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE
        : selectAllCountUnavailableReason,
      accessCheck: {
        scope: "evaluationRule:CUD",
      },
    },
  ];

  // Mobile collapses the whole toolbar away, so the batch-action surface (the
  // action menu + select-all banner it hosts) is gone — orphan selection
  // checkboxes would do nothing. Omit the select column on mobile until a
  // dedicated mobile action affordance exists.
  const isMobile = useIsMobile();
  const enableSorting = showToolbar;

  const baseColumns: LangfuseColumnDef<EventsTableRow>[] = [
    ...(showToolbar && !isMobile && !effectiveAgentScope
      ? [selectActionColumn]
      : []),
    createDateTableColumn<EventsTableRow>({
      accessorKey: "startTime",
      header: getEventsColumnName("startTime"),
      size: 150,
      enableHiding: true,
      enableSorting,
    }),
    createLangfuseEntityBadgeTableColumn<EventsTableRow>({
      accessorKey: "type",
      header: getEventsColumnName("type"),
      size: 50,
      enableSorting,
    }),
    createTextTableColumn<EventsTableRow>({
      accessorKey: "name",
      header: getEventsColumnName("name"),
      size: 150,
      enableSorting,
    }),
    createTextTableColumn<EventsTableRow>({
      accessorKey: "traceName",
      header: getEventsColumnName("traceName"),
      size: 150,
      enableSorting: true,
    }),
    createIOTableColumn<EventsTableRow>({
      accessorKey: "input",
      header: getEventsColumnName("input"),
      size: 300,
      getCell: (value, { row }) =>
        isIoPending(row.original.id) ? { type: "loading" } : value || undefined,
      singleLine: compactRows,
      enableHiding: true,
    }),
    createIOTableColumn<EventsTableRow>({
      accessorKey: "output",
      header: getEventsColumnName("output"),
      size: 300,
      getCell: (value, { row }) =>
        isIoPending(row.original.id) ? { type: "loading" } : value || undefined,
      singleLine: compactRows,
      variant: "output",
      enableHiding: true,
    }),
    createIOTableColumn<EventsTableRow>({
      accessorKey: "metadata",
      header: "Metadata",
      size: 300,
      headerTooltip: {
        description: "Add metadata to traces to track additional information.",
        href: "https://langfuse.com/docs/observability/features/metadata",
      },
      getCell: (value, { row }) =>
        isIoPending(row.original.id) ? { type: "loading" } : value || undefined,
      singleLine: compactRows,
      enableHiding: true,
    }),
    createTableColumn<EventsTableRow, ObservationLevelType>({
      accessorKey: "level",
      header: getEventsColumnName("level"),
      size: 100,
      headerTooltip: {
        description:
          "You can differentiate the importance of observations with the level attribute to control the verbosity of your traces and highlight errors and warnings.",
        href: "https://langfuse.com/docs/observability/features/log-levels",
      },
      enableHiding: true,
      enableSorting,
      loadingCell: <div className="bg-skeleton h-5 w-16 shrink-0 rounded-sm" />,
      renderCell: (level) =>
        level ? <ObservationLevelTag level={level} /> : <EmptyValue />,
    }),
    createIOTableColumn<EventsTableRow>({
      accessorKey: "statusMessage",
      header: getEventsColumnName("statusMessage"),
      size: 150,
      headerTooltip: {
        description:
          "Use a statusMessage to e.g. provide additional information on a status such as level=ERROR.",
        href: "https://langfuse.com/docs/observability/features/log-levels",
      },
      enableHiding: true,
      defaultHidden: true,
      getCell: (value) => value || undefined,
      singleLine: compactRows,
    }),
    createDurationTableColumn<EventsTableRow>({
      accessorKey: "latency",
      header: getEventsColumnName("latency"),
      size: 100,
      enableHiding: true,
      enableSorting,
    }),
    {
      accessorKey: "totalCost",
      header: getEventsColumnName("totalCost"),
      id: "totalCost",
      size: 120,
      cell: ({ row }) => {
        const value: number | undefined = row.getValue("totalCost");
        const type = row.original.type;

        if (!isObservationCostDisplayable(value, type)) {
          return <span>{formatObservationCost(value, type)}</span>;
        }

        return (
          <BreakdownTooltip
            details={row.original.costDetails}
            isCost
            pricingTierName={row.original.usagePricingTierName ?? undefined}
          >
            <div className="flex items-center gap-1">
              <span>{formatUsd(value)}</span>
              <InfoIcon size="sm" />
            </div>
          </BreakdownTooltip>
        );
      },
      enableHiding: true,
      enableSorting,
    },
    {
      accessorKey: "cost",
      header: "Cost",
      id: "cost",
      enableHiding: true,
      defaultHidden: true,
      cell: () => {
        return observations.status === "loading" ? (
          <div className="bg-skeleton h-4 w-1/2 rounded-md" />
        ) : null;
      },
      columns: [
        createTextTableColumn<EventsTableRow>({
          accessorFn: (row) =>
            formatObservationCost(row.cost.inputCost, row.type),
          id: "inputCost",
          header: getEventsColumnName("inputCost"),
          size: 120,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
        }),
        createNumberTableColumn<EventsTableRow>({
          accessorFn: (row) => getCachedInputCost(row.costDetails),
          id: "cachedInputCost",
          header: getEventsColumnName("cachedInputCost"),
          size: 140,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
          formatter: (value) => formatUsd(value),
        }),
        createTextTableColumn<EventsTableRow>({
          accessorFn: (row) =>
            formatObservationCost(row.cost.outputCost, row.type),
          id: "outputCost",
          header: getEventsColumnName("outputCost"),
          size: 120,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
        }),
      ] satisfies LangfuseColumnDef<EventsTableRow>[],
    },
    createNumberTableColumn<EventsTableRow>({
      accessorKey: "toolDefinitions",
      header: getEventsColumnName("toolDefinitions"),
      size: 120,
      enableHiding: true,
      enableSorting,
      defaultHidden: true,
      formatter: (value) =>
        formatNumber(value, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }),
    }),
    createNumberTableColumn<EventsTableRow>({
      accessorKey: "toolCalls",
      header: getEventsColumnName("toolCalls"),
      size: 100,
      enableHiding: true,
      enableSorting,
      defaultHidden: true,
      formatter: (value) =>
        formatNumber(value, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }),
    }),
    {
      accessorKey: "timeToFirstToken",
      id: "timeToFirstToken",
      header: getEventsColumnName("timeToFirstToken"),
      size: 150,
      enableHiding: true,
      enableSorting,
      cell: ({ row }) => {
        const timeToFirstToken: number | undefined =
          row.getValue("timeToFirstToken");

        return (
          <span>
            {timeToFirstToken ? (
              formatIntervalSeconds(timeToFirstToken)
            ) : (
              <EmptyValue />
            )}
          </span>
        );
      },
    },
    {
      accessorKey: "usage",
      header: "Usage",
      id: "usage",
      enableHiding: true,
      defaultHidden: true,
      cell: () => {
        return observations.status === "loading" ? (
          <div className="bg-skeleton h-4 w-1/2 rounded-md" />
        ) : null;
      },
      columns: [
        createNumberTableColumn<EventsTableRow>({
          accessorFn: (row) => {
            const { latency, usage } = row;
            if (latency === undefined) return undefined;
            if (usage.outputUsage === 0 && usage.totalUsage === 0)
              return undefined;
            if (!usage.outputUsage || !latency || latency <= 0)
              return undefined;

            return Number((usage.outputUsage / latency).toFixed(1));
          },
          id: "tokensPerSecond",
          header: getEventsColumnName("tokensPerSecond"),
          size: 200,
          formatter: (value) => String(value),
          defaultHidden: true,
          enableHiding: true,
          enableSorting,
        }),
        createNumberTableColumn<EventsTableRow>({
          id: "inputTokens",
          accessorFn: (row) => row.usage.inputUsage,
          header: getEventsColumnName("inputTokens"),
          size: 100,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
          formatter: (value) =>
            formatNumber(value, {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }),
        }),
        createNumberTableColumn<EventsTableRow>({
          accessorFn: (row) => getCachedInputMetric(row.usageDetails),
          id: "cachedInputTokens",
          header: getEventsColumnName("cachedInputTokens"),
          size: 140,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
          formatter: (value) =>
            formatNumber(value, {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }),
        }),
        createNumberTableColumn<EventsTableRow>({
          id: "outputTokens",
          accessorFn: (row) => row.usage.outputUsage,
          header: getEventsColumnName("outputTokens"),
          size: 100,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
          formatter: (value) =>
            formatNumber(value, {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }),
        }),
        createNumberTableColumn<EventsTableRow>({
          id: "totalTokens",
          accessorFn: (row) => row.usage.totalUsage,
          header: getEventsColumnName("totalTokens"),
          size: 100,
          enableHiding: true,
          defaultHidden: true,
          enableSorting,
          formatter: (value) =>
            formatNumber(value, {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }),
        }),
      ] satisfies LangfuseColumnDef<EventsTableRow>[],
    },
    {
      accessorKey: "providedModelName",
      id: "providedModelName",
      header: getEventsColumnName("providedModelName"),
      size: 150,
      enableHiding: true,
      enableSorting,
      cell: ({ row }) => {
        const model = row.getValue("providedModelName") as
          | string
          | null
          | undefined;
        const modelId = row.getValue("modelId") as string | undefined;

        return model ? (
          <ProvidedModelNameCell
            modelName={model}
            modelId={modelId}
            projectId={projectId}
            usageDetails={row.original.usageDetails}
          />
        ) : undefined;
      },
    },
    createIdTableColumn<EventsTableRow>({
      accessorKey: "promptName",
      header: getEventsColumnName("promptName"),
      headerTooltip: {
        description: "Link to prompt version in Langfuse prompt management.",
        href: "https://langfuse.com/docs/prompt-management/get-started",
      },
      size: 200,
      enableHiding: true,
      enableSorting,
      getValue: (_value, { row }) => {
        const promptName = row.original.promptName;
        const promptVersion = row.original.promptVersion;
        return promptName && promptVersion
          ? `${promptName} (v${promptVersion})`
          : undefined;
      },
    }),
    createTagTableColumn<EventsTableRow>({
      accessorKey: "environment",
      header: getEventsColumnName("environment"),
      size: 150,
      enableHiding: true,
    }),
    createTagsTableColumn<EventsTableRow>({
      accessorKey: "traceTags",
      header: getEventsColumnName("traceTags"),
      size: 250,
      enableHiding: true,
      shouldWrap: !compactRows,
    }),
    {
      accessorKey: "scores",
      header: "Scores",
      id: "scores",
      enableHiding: true,
      defaultHidden: true,
      cell: () => {
        return isColumnLoading ? (
          <div className="bg-skeleton h-4 w-1/2 rounded-md" />
        ) : null;
      },
      columns: scoreColumns,
    },
    createDateTableColumn<EventsTableRow>({
      accessorKey: "endTime",
      header: getEventsColumnName("endTime"),
      size: 150,
      enableHiding: true,
      enableSorting,
      defaultHidden: true,
    }),
    createIdTableColumn<EventsTableRow>({
      accessorKey: "traceId",
      header: getEventsColumnName("traceId"),
      size: 100,
      enableSorting,
      enableHiding: true,
      defaultHidden: true,
    }),
    createIdTableColumn<EventsTableRow>({
      accessorKey: "modelId",
      header: getEventsColumnName("modelId"),
      size: 100,
      enableHiding: true,
      defaultHidden: true,
    }),
    createTextTableColumn<EventsTableRow>({
      accessorKey: "version",
      header: getEventsColumnName("version"),
      size: 100,
      headerTooltip: {
        description: "Track changes via the version tag.",
        href: "https://langfuse.com/docs/observability/features/releases-and-versioning",
      },
      enableHiding: true,
      enableSorting,
      defaultHidden: true,
    }),
    createTextTableColumn<EventsTableRow>({
      accessorKey: "release",
      header: getEventsColumnName("release"),
      size: 100,
      headerTooltip: {
        description: "Track changes to your application via the release tag.",
        href: "https://langfuse.com/docs/observability/features/releases-and-versioning",
      },
      enableHiding: true,
      enableSorting,
      defaultHidden: true,
    }),
    createIdTableColumn<EventsTableRow>({
      accessorKey: "userId",
      header: getEventsColumnName("userId"),
      size: 150,
      enableHiding: true,
      defaultHidden: true,
    }),
    createIdTableColumn<EventsTableRow>({
      accessorKey: "sessionId",
      header: getEventsColumnName("sessionId"),
      size: 150,
      enableHiding: true,
      defaultHidden: true,
    }),
    ...(canViewTopics
      ? [
          {
            accessorKey: "topics",
            header: "Topics",
            id: "topics",
            enableHiding: true,
            defaultHidden: true,
            cell: () => null,
            // One column per facet with a live map, like score columns.
            columns: Object.keys(topicFilterOptions ?? {}).map(
              (facet): LangfuseColumnDef<EventsTableRow> => ({
                accessorKey: `topics-${facet}`,
                id: `topics-${facet}`,
                header: facet,
                size: 200,
                enableHiding: true,
                defaultHidden: true,
                cell: ({ row }) => (
                  <TraceTopicsCell
                    projectId={projectId}
                    rows={observations.rows ?? []}
                    traceId={row.original.traceId}
                    facet={facet}
                  />
                ),
              }),
            ),
          } satisfies LangfuseColumnDef<EventsTableRow>,
        ]
      : []),
  ];

  // Metadata columns are left out so their hidden default is never stored:
  // stored visibility lists only the metadata columns that are shown, and the
  // table hides every other one.
  const [storedColumnVisibility, setStoredColumnVisibility] =
    useColumnVisibility<EventsTableRow>(
      `eventsColumnVisibility-${projectId}`,
      baseColumns,
    );

  // One hidden-by-default column per metadata key observed on this project's
  // loaded rows (the key map the search bar suggests from) or shown by the
  // stored visibility.
  const metadataKeyColumns = getMetadataColumnKeys([
    ...Object.keys(observedMetadataPaths ?? {}),
    ...getShownMetadataKeys(storedColumnVisibility),
  ]).map((key) =>
    createTextTableColumn<EventsTableRow>({
      id: getMetadataColumnId(key),
      accessorFn: (row) => getMetadataColumnValue(row.metadata, key),
      header: key,
      size: 150,
      enableHiding: true,
      defaultHidden: true,
      // Keys and values are customer data.
      sensitive: true,
      mapValue: (value, { row }) =>
        isIoPending(row.original.id)
          ? { type: "loading" }
          : (value ?? undefined),
    }),
  );
  const metadataColumnIndex =
    baseColumns.findIndex((column) => column.id === "metadata") + 1;
  const columns: LangfuseColumnDef<EventsTableRow>[] =
    metadataKeyColumns.length > 0
      ? [
          ...baseColumns.slice(0, metadataColumnIndex),
          {
            accessorKey: "metadataKeys",
            id: "metadataKeys",
            header: "Metadata keys",
            // Keeps "Select All Columns" from showing every key; the group's
            // own Select All still does.
            enableHiding: false,
            defaultHidden: true,
            cell: () => null,
            columns: metadataKeyColumns,
          },
          ...baseColumns.slice(metadataColumnIndex),
        ]
      : baseColumns;
  const columnVisibility = withHiddenMetadataColumns(
    storedColumnVisibility,
    metadataKeyColumns.map((column) => column.accessorKey),
  );
  const setColumnVisibilityState = (next: VisibilityState) =>
    setStoredColumnVisibility(withoutHiddenMetadataColumns(next));

  const [columnOrder, setColumnOrder] = useColumnOrder<EventsTableRow>(
    `eventsColumnOrder-${projectId}`,
    columns,
  );

  const peekNavigationProps = usePeekNavigation({
    queryParams: ["observation", "display", "timestamp", "traceId"],
    tableName: eventsFilterConfig.tableName,
    isV4: true,
    paramsToMirrorPeekValue: ["observation"],
    extractParamsValuesFromRow: (row: EventsTableRow) => ({
      traceId: row.traceId || "",
      timestamp: row.timestamp?.toISOString() || "",
    }),
    expandConfig: {
      basePath: `/project/${projectId}/traces`,
      pathParam: "traceId",
    },
  });

  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.ObservationsEvents,
    projectId,
    stateUpdaters: {
      setOrderBy: setOrderByState,
      setFilters: setSavedViewFiltersWrapper,
      setExpandedFilters: queryFilter.onExpandedChange,
      setColumnOrder: setColumnOrder,
      setColumnVisibility: setColumnVisibilityState,
      setSearchQuery: setSearchQuery,
    },
    validationContext: {
      columns,
      filterColumnDefinition: eventsFilterConfig.columnDefinitions,
      expandableFilterColumns: eventsFilterConfig.facets.map(
        (facet) => facet.column,
      ),
      migrateFilterState: eventsFilterConfig.migrateFilterState,
    },
    currentFilterState: getAppRootSavedViewComparisonFilters(
      queryFilter.explicitFilterState,
      appRootDefault.isAutoManaged,
    ),
    currentExpandedFilters: queryFilter.expanded,
    disabled: disableSavedViews,
    allowBackendSystemPresets: true,
    onViewSelected: () => {
      resetPin();
      setPaginationState({ ...paginationState, page: 1 });
      setSelectedRows({});
      setSelectAll(false);
    },
    onViewApplied: (viewState) =>
      resetSearchBarDraft({
        filters: projectFiltersForSearchBar(viewState.filters),
        searchQuery: viewState.searchQuery ?? null,
        searchType,
      }),
  });
  viewControllersRef.current = viewControllers;

  const handleOrderByChange = (next: OrderByState) => {
    viewControllers.handleUserStateChange(orderByState, next);
    setOrderByState(next);
  };
  const handleColumnOrderChange: typeof setColumnOrder = (update) => {
    const next = typeof update === "function" ? update(columnOrder) : update;
    viewControllers.handleUserStateChange(columnOrder, next);
    setColumnOrder(next);
  };
  const handleColumnVisibilityChange: typeof setStoredColumnVisibility = (
    update,
  ) => {
    const next = withoutHiddenMetadataColumns(
      typeof update === "function" ? update(columnVisibility) : update,
    );
    viewControllers.handleUserStateChange(storedColumnVisibility, next);
    setStoredColumnVisibility(next);
  };

  const peekConfig: DataTablePeekViewProps | undefined = useMemo(() => {
    if (!showPeekPanel) return undefined;
    return {
      itemType: "TRACE",
      detailNavigationKey: detailPageListKeys.events,
      ...peekNavigationProps,
    };
  }, [peekNavigationProps, showPeekPanel]);

  const pendingTraceDeletions = usePendingTraceDeletions(projectId);
  const pendingTraceIds = useMemo(
    () =>
      pendingTraceDeletions.hiddenTraceIds(
        "events",
        (observations.rows ?? []).flatMap((observation) => {
          const candidate = traceDeleteCandidateFromEventsRow(observation);
          return candidate ? [candidate] : [];
        }),
      ),
    [pendingTraceDeletions, observations.rows],
  );

  const rows: EventsTableRow[] = useMemo(() => {
    const result =
      observations.status === "success" && observations.rows
        ? observations.rows.map((observation) => {
            // An inferred row links to evidence, but its supporting span only measures itself.
            const measured = observation.isInferred ? undefined : observation;
            return {
              id: observation.id,
              traceId: observation.traceId ?? undefined,
              type: observation.type ?? undefined,
              spanId: observation.id, // span_id maps to id
              parentSpanId: observation.parentObservationId ?? undefined,
              startTime: observation.startTime,
              endTime: measured?.endTime ?? undefined,
              timeToFirstToken: measured?.timeToFirstToken ?? undefined,
              scores: observation.scores ?? {},
              latency: measured?.latency ?? undefined,
              totalCost: measured?.totalCost ?? undefined,
              cost: {
                inputCost: measured?.inputCost ?? undefined,
                outputCost: measured?.outputCost ?? undefined,
              },
              name: observation.isInferred
                ? "Inferred · " +
                  (observation.traceName ||
                    observation.name ||
                    observation.traceId)
                : (observation.name ?? undefined),
              version: observation.version ?? "",
              release: observation.release ?? "",
              providedModelName: measured?.model ?? "",
              modelId: measured?.internalModelId ?? undefined,
              level: measured?.level,
              statusMessage: measured?.statusMessage ?? undefined,
              usage: {
                inputUsage: measured?.inputUsage,
                outputUsage: measured?.outputUsage,
                totalUsage: measured?.totalUsage,
              },
              promptId: observation.promptId ?? undefined,
              promptName: observation.promptName ?? undefined,
              promptVersion: observation.promptVersion?.toString() ?? undefined,
              traceTags: observation.traceTags ?? undefined,
              traceName: observation.traceName ?? undefined,
              timestamp: observation.startTime ?? undefined,
              usageDetails: measured?.usageDetails ?? {},
              costDetails: measured?.costDetails ?? {},
              usagePricingTierName: measured?.usagePricingTierName ?? undefined,
              environment: observation.environment ?? undefined,
              // I/O data comes from joined data already
              input: observation.input
                ? typeof observation.input === "string"
                  ? observation.input
                  : JSON.stringify(observation.input)
                : undefined,
              output: observation.output
                ? typeof observation.output === "string"
                  ? observation.output
                  : JSON.stringify(observation.output)
                : undefined,
              metadata: observation.metadata,
              userId: observation.userId ?? undefined,
              sessionId: observation.sessionId ?? undefined,
              completionStartTime: measured?.completionStartTime ?? undefined,
              toolDefinitions: measured?.toolDefinitionsCount ?? undefined,
              toolCalls: measured?.toolCallsCount ?? undefined,
            };
          })
        : [];

    return result;
  }, [observations]);

  const visibleRows = useMemo(
    () =>
      rows.filter((row) => !row.traceId || !pendingTraceIds.has(row.traceId)),
    [rows, pendingTraceIds],
  );

  const selectedObservationIds = useMemo(() => {
    const rowIds = new Set(observations.rows?.map((o) => o.id));
    return Object.keys(selectedRows).filter((id) => rowIds.has(id));
  }, [observations.rows, selectedRows]);

  const selectedObservationCount = selectAll
    ? totalCount
    : selectedObservationIds.length;

  const exampleObservation = useMemo(() => {
    const firstId = selectedObservationIds[0];
    const firstObs = observations.rows?.find((o) => o.id === firstId);
    return {
      id: firstObs?.id ?? "",
      traceId: firstObs?.traceId ?? "",
      startTime: firstObs?.startTime ?? undefined,
    };
  }, [selectedObservationIds, observations.rows]);

  const refreshConfig = {
    onRefresh: handleRefresh,
    isRefreshing: isFetching,
    interval: refreshInterval,
    setInterval: setRefreshInterval,
  };

  // Mobile collapses the whole toolbar into one Filters bottom sheet. Desktop
  // (≥768px) is byte-identical to before — everything below is gated on
  // `isMobile`, declared above near the column list.
  // Count shown on the mobile Filters trigger. Same source as the desktop
  // rail's active-facet count — distinct filtered COLUMNS (a facet can emit
  // several FilterState entries) — plus free-text search, which now also lives
  // in the sheet.
  const mobileActiveFilterCount =
    new Set(
      (queryFilter.explicitFilterState ?? []).map((filter) => filter.column),
    ).size +
    (searchQuery && searchQuery.trim().length > 0 ? 1 : 0) +
    (agentSearchEnabled && effectiveAgentScope?.name ? 1 : 0) +
    (agentSearchEnabled && effectiveAgentScope?.requireRun ? 1 : 0);

  const noResultsMessage = useMemo(() => {
    if (effectiveAgentScope?.requireRun === true)
      return <strong>No data</strong>;
    return undefined;
  }, [effectiveAgentScope?.requireRun]);

  const table = (
    <DataTableControlsProvider tableName={eventsFilterConfig.tableName}>
      <div className="flex h-full w-full flex-col">
        {showControlsInPageHeader && showToolbar && !isMobile && (
          <TableHeaderControls
            timeRange={timeRange}
            setTimeRange={setTimeRange}
            refresh={refreshConfig}
          />
        )}
        {/* Mobile: a single toolbar row — Filters(N) sheet trigger + view-mode
            toggle. Search, time range, preset chips, saved views and the facet
            sidebar all move INTO the sheet (same controllers, hosted there).
            Columns / row-height / export are omitted on the card list. */}
        {(showSearchBar || showToolbar || showFilterSidebar) && isMobile && (
          <div className="my-2 flex items-center gap-2 px-2">
            <MobileFiltersSheet
              activeCount={mobileActiveFilterCount}
              resultCount={totalCount}
              onClearAll={() => {
                queryFilter.clearAll();
                if (agentSearchEnabled && effectiveAgentScope)
                  onAgentScopeChange?.(undefined);
                handleSearchQueryChange("");
                resetSearchBarDraft({
                  filters: projectFiltersForSearchBar([]),
                  searchQuery: null,
                  searchType,
                });
              }}
              search={
                showSearchBar &&
                (searchBarMode ? (
                  <div className="flex min-w-0 flex-col gap-2">
                    <AgentSearchBarRow
                      size={showControlsInPageHeader ? "large" : "default"}
                      key={`${viewControllers.filterEditorResetKey}-${queryFilter.draftResetKey}`}
                      registry={searchRegistry}
                      managedEnvironmentPolicy={
                        queryFilter.managedEnvironmentPolicyConfig
                      }
                      projectId={projectId}
                      tableName={eventsFilterConfig.tableName}
                      isV4={true}
                      store={searchBarStore}
                      commit={searchBarCommit}
                      hiddenFilters={searchBarHiddenFilters}
                      observed={observedOptions}
                      erroredColumns={erroredColumns}
                      retryingColumns={retryingColumns}
                      fieldReason={
                        chartActive
                          ? (name, filter) =>
                              agentChartSearchFieldReason(
                                name,
                                searchRegistry,
                                filter,
                              )
                          : undefined
                      }
                      freeTextReason={
                        chartFreeTextIgnored
                          ? CHART_SEARCH_QUERY_REASON
                          : undefined
                      }
                      onApplyFilters={(filters) =>
                        searchBarApplyFilters(projectSearchBarFilters(filters))
                      }
                      onRequestColumns={requestColumns}
                      onRetryColumn={retryColumn}
                      aiDataContext={aiDataContext}
                      aiScoreNames={aiScoreNames}
                      // Flush inside the sheet: the section container owns the
                      // padding, so the bar lines up with time range / presets.
                      spacing="flush"
                    />
                  </div>
                ) : (
                  // Externally controlled filters retain the host's search input.
                  <MobileFullTextSearch
                    currentQuery={searchQuery ?? undefined}
                    updateQuery={handleSearchQueryChange}
                    tableName={eventsFilterConfig.tableName}
                  />
                ))
              }
              headerControls={
                showToolbar && (
                  <div className="flex min-w-0 flex-wrap items-center gap-1">
                    <TableTimeRangePicker
                      compact
                      timeRange={timeRange}
                      setTimeRange={setTimeRange}
                    />
                    <DataTableRefreshButton
                      compact
                      onRefresh={refreshConfig.onRefresh}
                      isRefreshing={refreshConfig.isRefreshing}
                      interval={refreshConfig.interval}
                      setInterval={refreshConfig.setInterval}
                    />
                  </div>
                )
              }
              presets={
                !showToolbar ||
                disableSavedViews ||
                !categoryPresetChipCatalog ? undefined : (
                  <CategoryPresetChips
                    catalog={categoryPresetChipCatalog}
                    // URL viewId only — the sessionStorage appliedViewId can
                    // go stale under explicit URL state and light the wrong
                    // chip (see demoteViewOnUserFilterEdit).
                    activeViewId={viewControllers.selectedViewId}
                    onApplyView={viewControllers.handleSetViewId}
                    applyViewState={viewControllers.applyViewState}
                    onPreviewView={previewViewInSearchBar}
                  />
                )
              }
              savedViews={
                !showToolbar || disableSavedViews ? undefined : (
                  <TableViewPresetsDrawer
                    viewConfig={{
                      tableName: TableViewPresetTableName.ObservationsEvents,
                      projectId,
                      controllers: viewControllers,
                    }}
                    currentState={{
                      orderBy: orderByState ?? null,
                      filters: queryFilter.explicitFilterState ?? [],
                      columnOrder,
                      columnVisibility: storedColumnVisibility,
                      searchQuery: searchQuery ?? "",
                    }}
                  />
                )
              }
              facets={
                showFilterSidebar && (
                  <AgentSidebarControls
                    key={`${viewControllers.filterEditorResetKey}-${queryFilter.draftResetKey}`}
                    agentScope={effectiveAgentScope}
                    onAgentScopeChange={onAgentScopeChange}
                    queryFilter={queryFilter}
                    filterWithAI={sidebarAiFiltersEnabled}
                    blockedColumnReason={
                      chartActive ? chartBlockedColumnReason : undefined
                    }
                    // inline: flow at natural height in the sheet's single scroll
                    // (no internal ScrollArea). Desktop sidebar stays default.
                    layout="inline"
                  />
                )
              }
            />
            {chartEnabled && (
              <ViewModeToggle
                mode={chartViewMode}
                onModeChange={setChartViewMode}
              />
            )}
          </div>
        )}
        {(showSearchBar || showToolbar) && !isMobile && (
          <div
            className={cn(
              // This is a table-internal sticky band below PageHeader. Using
              // top-banner-offset here pushes the band down by the viewport
              // header/banner offset and leaves a large blank gap above it.
              // pb-3 gives the band breathing room above the table.
              searchBarMode && "bg-background sticky top-0 z-30 pb-3",
            )}
          >
            {/* Search bar row: full-width query composer. In bar mode it sticks
                together with the toolbar below, so the toolbar controls cannot
                scroll underneath and render half-clipped. When
                showControlsInPageHeader is set (the standalone traces/
                observations pages), time-range + refresh are hoisted to the
                page header via TableHeaderControls; otherwise they remain in
                the toolbar row below. */}
            {searchBarMode && (
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <AgentSearchBarRow
                    size={showControlsInPageHeader ? "large" : "default"}
                    key={`${viewControllers.filterEditorResetKey}-${queryFilter.draftResetKey}`}
                    registry={searchRegistry}
                    managedEnvironmentPolicy={
                      queryFilter.managedEnvironmentPolicyConfig
                    }
                    projectId={projectId}
                    tableName={eventsFilterConfig.tableName}
                    isV4={true}
                    store={searchBarStore}
                    commit={searchBarCommit}
                    hiddenFilters={searchBarHiddenFilters}
                    observed={observedOptions}
                    erroredColumns={erroredColumns}
                    retryingColumns={retryingColumns}
                    fieldReason={
                      chartActive
                        ? (name, filter) =>
                            agentChartSearchFieldReason(
                              name,
                              searchRegistry,
                              filter,
                            )
                        : undefined
                    }
                    freeTextReason={
                      chartFreeTextIgnored
                        ? CHART_SEARCH_QUERY_REASON
                        : undefined
                    }
                    onApplyFilters={(filters) =>
                      searchBarApplyFilters(projectSearchBarFilters(filters))
                    }
                    onRequestColumns={requestColumns}
                    onRetryColumn={retryColumn}
                    aiDataContext={aiDataContext}
                    aiScoreNames={aiScoreNames}
                    spacing="page"
                  />
                </div>
              </div>
            )}
            {/* Toolbar spanning full width */}
            {showToolbar && (
              <DataTableToolbar
                columns={columns}
                className={searchBarMode ? "px-3" : undefined}
                rowClassName={searchBarMode ? "my-1" : undefined}
                filterState={queryFilter.explicitFilterState}
                tableName={eventsFilterConfig.tableName}
                isV4={true}
                searchConfig={
                  // In search-bar mode full-text search (bare text +
                  // content:/input:/output:) lives inline in the bar, so the
                  // legacy toolbar search field is hidden.
                  !showSearchBar || searchBarMode
                    ? undefined
                    : {
                        metadataSearchFields: [
                          "ID",
                          "Name",
                          "Trace Name",
                          "Model",
                        ],
                        updateQuery: handleSearchQueryChange,
                        currentQuery: searchQuery ?? undefined,
                        searchType,
                        setSearchType: handleSearchTypeChange,
                        tableAllowsFullTextSearch: true,
                      }
                }
                // In bar mode the toolbar search field is hidden, so source the
                // saved-view search query from the live URL state (the bar writes
                // free text there) rather than the toolbar's empty local mirror.
                currentSearchQuery={
                  !showSearchBar || searchBarMode
                    ? (searchQuery ?? "")
                    : undefined
                }
                columnsWithCustomSelect={[
                  "providedModelName",
                  "name",
                  "promptName",
                ]}
                columnVisibility={columnVisibility}
                setColumnVisibility={handleColumnVisibilityChange}
                columnOrder={columnOrder}
                setColumnOrder={handleColumnOrderChange}
                orderByState={orderByState}
                rowHeight={rowHeight}
                setRowHeight={setRowHeight}
                customRowHeight={customRowHeightMenu(rowHeights)}
                timeRange={
                  showControlsInPageHeader || externalDateRange
                    ? undefined
                    : timeRange
                }
                setTimeRange={
                  showControlsInPageHeader || externalDateRange
                    ? undefined
                    : setTimeRange
                }
                viewModeToggle={
                  chartEnabled ? (
                    <ViewModeToggle
                      mode={chartViewMode}
                      onModeChange={setChartViewMode}
                    />
                  ) : undefined
                }
                refreshConfig={
                  showControlsInPageHeader ? undefined : refreshConfig
                }
                actionButtons={[
                  hasBatchExportAccess && !effectiveAgentScope ? (
                    <BatchExportTableButton
                      {...{
                        projectId,
                        filterState,
                        orderByState,
                        searchQuery,
                        searchType,
                      }}
                      tableName={BatchExportTableName.Events}
                      disabledReason={
                        hasTopicFilter
                          ? TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE
                          : undefined
                      }
                      key="batchExport"
                    />
                  ) : null,
                  queuedEvaluation.status.kind === "started" ? (
                    <QueuedEvaluationStatus
                      key="queued-evaluation-status"
                      ref={queuedEvaluation.setStatusRef}
                      projectId={projectId}
                      label={queuedEvaluation.status.label}
                      onDismiss={queuedEvaluation.dismiss}
                      onPauseReset={queuedEvaluation.onPauseReset}
                      onResumeReset={queuedEvaluation.onResumeReset}
                    />
                  ) : null,
                  !chartActive &&
                  !effectiveAgentScope &&
                  (selectedObservationIds.length > 0 || selectAll) ? (
                    <ConnectedAddTracesToAnnotationQueueDialogController
                      key="observations-multi-select-actions"
                      projectId={projectId}
                      actionId={ActionId.ObservationAddToAnnotationQueue}
                      tableName={BatchExportTableName.Events}
                      alternateTableName={BatchExportTableName.Observations}
                      objectLabel="observations"
                      description={`Add ${itemCountDisplay} selected observations to an annotation queue.`}
                      onAddToQueue={handleAddToAnnotationQueue}
                      onSuccess={() => {
                        setSelectedRows({});
                        setSelectAll(false);
                      }}
                    >
                      {({ openDialog }) => (
                        <TableActionMenu
                          projectId={projectId}
                          actions={tableActions}
                          tableName={BatchExportTableName.Observations}
                          selectedCount={selectedObservationCount}
                          onClearSelection={() => {
                            setSelectedRows({});
                            setSelectAll(false);
                          }}
                          onCustomAction={(actionType) => {
                            if (
                              actionType ===
                              ActionId.ObservationAddToAnnotationQueue
                            ) {
                              openDialog();
                            }
                            if (
                              actionType === ActionId.ObservationBatchEvaluation
                            ) {
                              setShowRunEvaluationDialog(true);
                            }
                            if (
                              actionType === ActionId.ObservationAddToDataset
                            ) {
                              setShowAddToDatasetDialog(true);
                            }
                          }}
                        />
                      )}
                    </ConnectedAddTracesToAnnotationQueueDialogController>
                  ) : null,
                ]}
                // No row selection in chart mode — the table (and its select-all
                // banner) is hidden, so a stale selection must not keep the batch
                // menu (incl. Delete) operable. The selection is preserved and
                // reappears on switching back to Table.
                multiSelect={
                  chartActive || effectiveAgentScope
                    ? undefined
                    : {
                        selectAll,
                        setSelectAll,
                        selectedRowIds: selectedObservationIds,
                        setRowSelection: setSelectedRows,
                        totalCount,
                        // totalCount stays null until select-all triggers the lazy
                        // count query; hasNextPage lets the select-all banner show
                        // without an eager count over the events table.
                        hasNextPage: hasMore,
                        pageSize: paginationState.limit,
                        pageIndex: paginationState.page - 1,
                      }
                }
                // Scoped registries keep AI filtering in the sidebar.
                filterWithAI={sidebarAiFiltersEnabled}
                // Category-preset chips + "My Views" pill share the toolbar row,
                // left-aligned, so they sit on the same line as the right-aligned
                // Columns/Export controls.
                leadingControls={
                  !showToolbar || disableSavedViews ? undefined : (
                    <div className="flex flex-wrap items-center gap-2">
                      {categoryPresetChipCatalog && (
                        <CategoryPresetChips
                          catalog={categoryPresetChipCatalog}
                          // URL viewId only — the sessionStorage appliedViewId
                          // can go stale under explicit URL state and light the
                          // wrong chip (see demoteViewOnUserFilterEdit).
                          activeViewId={viewControllers.selectedViewId}
                          onApplyView={viewControllers.handleSetViewId}
                          applyViewState={viewControllers.applyViewState}
                          onPreviewView={previewViewInSearchBar}
                        />
                      )}
                      <TableViewPresetsDrawer
                        viewConfig={{
                          tableName:
                            TableViewPresetTableName.ObservationsEvents,
                          projectId,
                          controllers: viewControllers,
                        }}
                        currentState={{
                          orderBy: orderByState ?? null,
                          filters: queryFilter.explicitFilterState ?? [],
                          columnOrder,
                          columnVisibility: storedColumnVisibility,
                          searchQuery: searchQuery ?? "",
                        }}
                      />
                    </div>
                  )
                }
              />
            )}
          </div>
        )}

        {/* Content area with sidebar and table. The facet sidebar stays in
            search-bar mode and syncs bidirectionally with the bar. */}
        <ResizableFilterLayout>
          {/* On mobile the facet sidebar moves into the Filters sheet above,
              so it is not rendered inline here (leaving only the table content
              in the layout). */}
          {showFilterSidebar && !isMobile && (
            <AgentSidebarControls
              key={`${viewControllers.filterEditorResetKey}-${queryFilter.draftResetKey}`}
              agentScope={effectiveAgentScope}
              onAgentScopeChange={onAgentScopeChange}
              queryFilter={queryFilter}
              filterWithAI={sidebarAiFiltersEnabled}
              // In chart mode, block filters the chart can't apply — active or
              // not — dimmed + hover reason, matching the search bar.
              blockedColumnReason={
                chartActive ? chartBlockedColumnReason : undefined
              }
            />
          )}

          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Pulse strip (LFE-14451): table-width, so the facet sidebar keeps
                its full height (design feedback); hidden in full chart mode. */}
            {showPulseStrip && (
              <EventsOutlierStrip
                projectId={projectId}
                agentScope={effectiveAgentScope}
                filterState={filterState}
                fromTimestamp={chartTimeWindow.from}
                toTimestamp={chartTimeWindow.to}
                searchIgnored={!effectiveAgentScope && Boolean(searchQuery)}
                onSelectRange={onDateRangeChange ?? setTimeRangeTransient}
                topicStripe={topicStripe}
              />
            )}
            {chartEnabled && chartViewMode === "chart" ? (
              <EventsChartView
                projectId={projectId}
                agentScope={effectiveAgentScope}
                filterState={filterState}
                fromTimestamp={chartTimeWindow.from}
                toTimestamp={chartTimeWindow.to}
                config={chartConfig}
                onConfigChange={setChartConfig}
              />
            ) : (
              // No remount key: keying this on the fetch timestamp threw the
              // table (and its scroll position) away on every refresh. The body
              // re-renders on the new row array by itself.
              <DataTable
                tableName="observations"
                // The strip above carries the section line.
                topRule={showPulseStrip ? "hairline" : undefined}
                columns={columns}
                peekView={peekConfig}
                isFetching={isFetching}
                noResultsMessage={noResultsMessage}
                errorMessage={errorMessage}
                errorDescription={(() => {
                  if (errorHttpStatus === 422) {
                    return (
                      observationsError?.message || RESOURCE_LIMIT_ERROR_MESSAGE
                    );
                  }
                  if (
                    errorHttpStatus &&
                    errorHttpStatus >= 400 &&
                    errorHttpStatus < 500
                  ) {
                    return observationsError?.message || undefined;
                  }
                  return undefined;
                })()}
                onRetry={refetchObservations}
                data={(() => {
                  if (observations.status === "loading" || isViewLoading) {
                    return { isLoading: true, isError: false };
                  }
                  if (observations.status === "error") {
                    return { isLoading: false, isError: true };
                  }
                  return {
                    isLoading: false,
                    isError: false,
                    data: visibleRows,
                  };
                })()}
                pagination={
                  limitRows
                    ? undefined
                    : {
                        totalCount,
                        hasNextPage: hasMore,
                        hideTotalCount: !effectiveAgentScope,
                        canJumpPages: false,
                        resultCountLabel:
                          effectiveAgentScope?.selection && totalCount !== null
                            ? `Total ${formatNumber(totalCount, { minimumFractionDigits: 0 })}`
                            : undefined,
                        approxTotalCount: effectiveAgentScope?.selection
                          ? undefined
                          : approxTotalCount,
                        isApproxTotalCountLoading,
                        approxTotalCountIsPartialScope:
                          approxTotalCountIsPartial,
                        onChange: (updater) => {
                          const newState =
                            typeof updater === "function"
                              ? updater({
                                  pageIndex: paginationState.page - 1,
                                  pageSize: paginationState.limit,
                                })
                              : updater;
                          // Leaving page 1 freezes both bounds at the newest
                          // row still on screen. Later pages pass their own
                          // top row; the hook keeps the page-1 snapshot.
                          pinOnLeavingFirstPage(
                            newState.pageIndex,
                            rows[0]?.startTime ?? undefined,
                          );
                          setPaginationState({
                            page: newState.pageIndex + 1,
                            limit: newState.pageSize,
                          });
                        },
                        state: {
                          pageIndex: paginationState.page - 1,
                          pageSize: paginationState.limit,
                        },
                        options: TRACING_PAGE_SIZE_OPTIONS,
                      }
                }
                rowSelection={selectedRows}
                highlightAllRows={selectAll}
                setRowSelection={setSelectedRows}
                setOrderBy={handleOrderByChange}
                orderBy={orderByState}
                columnOrder={columnOrder}
                onColumnOrderChange={handleColumnOrderChange}
                columnVisibility={columnVisibility}
                onColumnVisibilityChange={handleColumnVisibilityChange}
                rowHeight={rowHeight}
                customRowHeightPx={rowHeights.activeHeightPx}
                onCustomRowHeightChange={
                  showToolbar ? rowHeights.setCustomPx : undefined
                }
                onSelectRowHeight={showToolbar ? setRowHeight : undefined}
                onRowClick={(row, event) => {
                  // Handle Command/Ctrl+click to open observation in new tab
                  if (event && (event.metaKey || event.ctrlKey)) {
                    // Prevent the default peek behavior
                    event.preventDefault();

                    // Construct the observation URL directly to avoid race conditions
                    const observationId = row.id;
                    const traceId = row.traceId;
                    const timestamp = row.timestamp;

                    if (traceId) {
                      const observationUrl = buildEventsTableTracePath({
                        projectId,
                        traceId,
                        observationId,
                        timestamp,
                        agentScope: effectiveAgentScope,
                        dateRange: chartTimeWindow,
                      });

                      window.open(
                        getSafeRedirectPath(observationUrl),
                        "_blank",
                        "noopener,noreferrer",
                      );
                    }
                  }
                  // For normal clicks, let the data-table handle opening the peek view
                }}
              />
            )}
          </div>
        </ResizableFilterLayout>
        {peekConfig && (
          <TablePeekViewObservationDetail
            {...peekConfig}
            projectId={projectId}
          />
        )}
      </div>

      {showRunEvaluationDialog && !effectiveAgentScope && (
        <RunEvaluationDialog
          projectId={projectId}
          selectedObservationIds={selectedObservationIds}
          query={{
            filter: filterState,
            orderBy: orderByState,
            searchQuery: searchQuery ?? undefined,
            searchType,
          }}
          selectAll={selectAll}
          totalCount={totalCount ?? 0}
          onClose={() => {
            setShowRunEvaluationDialog(false);
          }}
          onCloseAutoFocus={queuedEvaluation.onDialogCloseAutoFocus}
          onSuccess={(summary) => {
            setSelectedRows({});
            setSelectAll(false);
            if (summary) {
              queuedEvaluation.markStarted({
                label: formatQueuedEvaluationMessage(summary),
              });
            }
          }}
          exampleObservation={exampleObservation}
        />
      )}

      {showAddToDatasetDialog && !effectiveAgentScope && (
        <AddObservationsToDatasetDialog
          isV4
          projectId={projectId}
          selectedObservationIds={selectedObservationIds}
          query={{
            filter: filterState,
            orderBy: orderByState,
            searchQuery: searchQuery ?? undefined,
            searchType,
          }}
          selectAll={selectAll}
          totalCount={totalCount ?? 0}
          onClose={() => {
            setShowAddToDatasetDialog(false);
          }}
          onSuccess={() => {
            setSelectedRows({});
            setSelectAll(false);
          }}
          exampleObservation={exampleObservation}
        />
      )}
    </DataTableControlsProvider>
  );

  return (
    <AgentNamesProvider
      projectId={projectId}
      enabled={agentSidebarEnabled}
      dateRange={chartTimeWindow}
      rangeToken={rangeToString(timeRange)}
    >
      {table}
    </AgentNamesProvider>
  );
}

/** implicitEnvironmentConfig hides internal environments unless all environments are shown */
function implicitEnvironmentConfig(showAllEnvironments: boolean) {
  if (showAllEnvironments) return undefined;
  return DEFAULT_SIDEBAR_IMPLICIT_ENVIRONMENT_CONFIG;
}
