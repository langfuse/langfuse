/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable no-nested-ternary, react/no-unstable-nested-components */
import { useRouter } from "next/router";
import { DataTable } from "@/src/components/table/data-table";
import { TRACING_PAGE_SIZE_OPTIONS } from "@/src/components/table/DataTablePagination";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import {
  DataTableControlsProvider,
  DataTableControls,
} from "@/src/components/table/data-table-controls";
import { createTagTableColumn } from "@/src/components/design-system/table/columns/createTagTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createLinkListTableColumn } from "@/src/components/design-system/table/columns/createLinkListTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createTokenUsageTableColumn } from "@/src/components/design-system/table/columns/createTokenUsageTableColumn";
import { StickySearchableTableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import {
  type UseSidebarFilterStateOptions,
  useSidebarFilterState,
} from "@/src/features/filters/hooks/useSidebarFilterState";

import {
  getSessionFilterConfig,
  SESSION_COLUMN_TO_BACKEND_KEY,
  type SessionOmittableFilterColumn,
} from "@/src/features/filters/config/sessions-config";

import { buildSidebarFilterSessionContextId } from "@/src/features/filters/lib/persistedSidebarFilterQuery";
import { transformFiltersForBackend } from "@/src/features/filters/lib/filter-transform";
import { sortOptionValues } from "@/src/features/filters/lib/option-sort";
import { sessionsFieldRegistry } from "@/src/features/filters/config/sessionsSearchRegistry";

import {
  DEFAULT_SIDEBAR_IMPLICIT_ENVIRONMENT_CONFIG,
  type FilterState,
  BatchExportTableName,
  TableViewPresetTableName,
  AnnotationQueueObjectType,
  BatchActionType,
  ActionId,
  type TimeFilter,
  type ScoreAggregate,
} from "@langfuse/shared";

import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import { api } from "@/src/utils/api";
import { formatIntervalSeconds } from "@/src/utils/dates";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { type RouterOutput } from "@/src/utils/types";
import type Decimal from "decimal.js";
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import { useTableDateRange } from "@/src/hooks/useTableDateRange";
import { tablePlaceholderOptions } from "@/src/components/table/utils/tablePlaceholder";
import { toAbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { joinSessionCoreAndMetrics } from "@/src/features/sessions/session-row-data";
import { default as TagList } from "@/src/features/tag/components/TagList";
import {
  customRowHeightMenu,
  isCompactRowHeight,
  useCompactRows,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { TableHeaderControls } from "@/src/components/table/TableHeaderControls";
import { cn } from "@/src/utils/tailwind";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import { useTableViewFilterChange } from "@/src/components/table/table-view-presets/hooks/useTableViewFilterChange";
import { useSelectAll } from "@/src/features/table/hooks/useSelectAll";
import type { TableAction } from "@/src/features/table/types";
import { TableActionMenu } from "@/src/features/table/components/TableActionMenu";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { type RowSelectionState } from "@tanstack/react-table";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { useScoreColumns } from "@/src/features/scores/hooks/useScoreColumns";
import { scoreFilters } from "@/src/features/scores/lib/scoreColumns";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { BatchExportTableButton } from "@/src/components/BatchExportTableButton";

import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";

import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { TablePeekViewSessionDetail } from "@/src/components/table/peek/TablePeekViewSessionDetail/TablePeekViewSessionDetail";

export type SessionTableRow = {
  id: string;
  createdAt: Date;
  userIds: string[] | undefined;
  countTraces: number | undefined;
  sessionDuration: number | null | undefined;
  inputCost: Decimal | undefined;
  outputCost: Decimal | undefined;
  totalCost: Decimal | undefined;
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  totalTokens: number | undefined;
  traceTags: string[] | undefined;
  environment?: string;
  scores?: ScoreAggregate;
};

export type SessionTableProps = {
  projectId: string;
  userId?: string;
  omittedFilter?: SessionOmittableFilterColumn[];
  isV4?: boolean;
  /**
   * When true, render the time-range picker and auto-refresh button in the
   * page header (next to the title) via the header controls slot, instead of
   * inside the table toolbar. Only used when the table is the primary content
   * of a `Page`.
   */
  showControlsInPageHeader?: boolean;
  /** Holds back the session peek, which renders outside the table, while the table is out of sight. */
  isPeekHeld?: boolean;
};

function SessionTraceTags({
  tags,
  fallbackCompact,
}: {
  tags: string[];
  fallbackCompact: boolean;
}) {
  const compact = useCompactRows(fallbackCompact);
  return (
    <div className={cn("flex gap-x-2 gap-y-1", !compact && "flex-wrap")}>
      <TagList selectedTags={tags} isLoading={false} viewOnly />
    </div>
  );
}

export default function SessionsTable({
  projectId,
  userId,
  omittedFilter = [],
  isV4 = false,
  showControlsInPageHeader = false,
  isPeekHeld = false,
}: SessionTableProps) {
  const router = useRouter();
  const sessionTimelineEnabled = useIsFeatureEnabled("sessionViewV2Timeline", {
    projectId,
  });
  const useSessionPeek = isV4 && sessionTimelineEnabled;
  const { openPeek, closePeek, expandPeek, resolveDetailNavigationPath } =
    usePeekNavigation({
      tableName: "sessions",
      isV4,
      expandConfig: { basePath: `/project/${projectId}/sessions` },
      preserveOnDetailNavigation: [
        "traceView",
        "traceFilter",
        "tracesWithoutMatches",
        "sessionView",
        "traceTab",
      ],
      queryParams: [
        "sessionPeek",
        "traceId",
        "timestamp",
        "aggregation",
        "observation",
        "traceView",
        "traceFilter",
        "tracesWithoutMatches",
        "sessionView",
        "traceTab",
        "comments",
        "commentObjectId",
        "commentObjectType",
        "annotation",
      ],
    });
  const capture = usePostHogClientCapture();
  const sessionsFilterConfig = useMemo(
    () => getSessionFilterConfig(omittedFilter, isV4),
    [isV4, omittedFilter],
  );
  const { setDetailPageList } = useDetailPageLists();
  const { timeRange, setTimeRange } = useTableDateRange(projectId);
  const hasBatchExportAccess = useHasProjectAccess({
    projectId,
    scope: "batchExports:create",
  });

  // Convert timeRange to absolute date range for compatibility
  const dateRange = useMemo(() => {
    return toAbsoluteTimeRange(timeRange) ?? undefined;
  }, [timeRange]);
  const [selectedRows, setSelectedRows] = useState<RowSelectionState>({});

  const userIdFilter: FilterState = userId
    ? [
        {
          column: "User IDs",
          type: "arrayOptions",
          operator: "any of",
          value: [userId],
        },
      ]
    : [];

  const dateRangeFilter: FilterState = dateRange
    ? [
        {
          column: "createdAt",
          type: "datetime",
          operator: ">=",
          value: dateRange.from,
        },
        ...(dateRange.to
          ? [
              {
                column: "createdAt",
                type: "datetime",
                operator: "<=",
                value: dateRange.to,
              } as const,
            ]
          : []),
      ]
    : [];

  const environmentFilterOptions =
    api.projects.environmentFilterOptions.useQuery(
      {
        projectId,
        fromTimestamp: dateRange?.from,
      },
      {
        trpc: { context: { skipBatch: true } },
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        staleTime: Infinity,
      },
    );

  const environmentOptions = useMemo(
    () =>
      environmentFilterOptions.data?.map((value) => value.environment) ??
      undefined,
    [environmentFilterOptions.data],
  );

  const { selectAll, setSelectAll } = useSelectAll(projectId, "sessions");

  const [paginationState, setPaginationState] = usePaginationState(0, 50, {
    page: "pageIndex",
    limit: "pageSize",
  });

  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "sessions",
    "s",
  );
  const compactRows = isCompactRowHeight(
    rowHeight,
    rowHeights.mode,
    rowHeights.activeHeightPx,
  );

  const [orderByState, setOrderByState] = useOrderByState({
    column: "createdAt",
    order: "DESC",
  });

  // dateRangeFilter contains only createdAt datetime filters, pass directly to API
  const filterOptionsV3 = api.sessions.filterOptions.useQuery(
    {
      projectId,
      timestampFilter:
        dateRangeFilter.length > 0
          ? (dateRangeFilter as TimeFilter[])
          : undefined,
    },
    {
      enabled: !isV4,
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  const filterOptionsV4 = api.sessions.filterOptionsFromEvents.useQuery(
    {
      projectId,
      timestampFilter:
        dateRangeFilter.length > 0
          ? (dateRangeFilter as TimeFilter[])
          : undefined,
    },
    {
      enabled: isV4,
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  const filterOptions = isV4 ? filterOptionsV4 : filterOptionsV3;
  const eventToolOptions = useEventsFilterOptions({
    projectId,
    refiningFilter: [
      {
        column: "sessionId",
        type: "string",
        operator: "is not empty",
        value: "",
      },
    ],
    startTimeFilter: (dateRangeFilter as TimeFilter[]).map((item) => ({
      ...item,
      column: "startTime" as const,
    })),
    columns: ["toolNames", "calledToolNames"],
    enabled: isV4,
    silence422: true,
  });

  const newFilterOptions = useMemo(() => {
    const scoreCategories =
      filterOptions.data?.score_categories?.reduce(
        (acc, score) => {
          acc[score.label] = score.values;
          return acc;
        },
        {} as Record<string, string[]>,
      ) ?? undefined;

    const scoresNumeric = filterOptions.data?.scores_avg ?? undefined;
    const scoresBoolean = filterOptions.data?.score_booleans ?? undefined;

    return {
      environment: environmentOptions,
      userIds:
        filterOptions.data?.userIds.map((u) => ({
          value: u.value,
          count: Number(u.count),
        })) ?? undefined,
      // tags don't have counts; they read A→Z
      tags: sortOptionValues(filterOptions.data?.tags.map((t) => t.value)),
      toolNames: eventToolOptions.filterOptions.toolNames,
      calledToolNames: eventToolOptions.filterOptions.calledToolNames,
      sessionDuration: [],
      countTraces: [],
      inputTokens: [],
      outputTokens: [],
      totalTokens: [],
      inputCost: [],
      outputCost: [],
      totalCost: [],
      score_categories: scoreCategories,
      scores_avg: scoresNumeric,
      score_booleans: scoresBoolean,
    };
  }, [
    environmentOptions,
    filterOptions.data,
    eventToolOptions.filterOptions.toolNames,
    eventToolOptions.filterOptions.calledToolNames,
  ]);

  const isSidebarFilterLoading =
    filterOptions.isPending ||
    environmentFilterOptions.isPending ||
    (isV4 && eventToolOptions.isFilterOptionsPending);

  const { viewControllersRef, onExplicitFilterStateChange } =
    useTableViewFilterChange();

  const queryFilterOptions: UseSidebarFilterStateOptions = useMemo(
    () => ({
      loading: isSidebarFilterLoading,
      erroredColumns: eventToolOptions.erroredColumns,
      retryingColumns: eventToolOptions.retryingColumns,
      onRetryColumn: eventToolOptions.retryColumn,
      onExplicitFilterStateChange,
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: buildSidebarFilterSessionContextId(
        projectId,
        userId ? "user" : undefined,
      ),
      // Sidebar-only implicit environment defaults
      implicitDefaultConfig: DEFAULT_SIDEBAR_IMPLICIT_ENVIRONMENT_CONFIG,
      isV4,
    }),
    [
      isV4,
      isSidebarFilterLoading,
      eventToolOptions.erroredColumns,
      eventToolOptions.retryingColumns,
      eventToolOptions.retryColumn,
      projectId,
      userId,
      onExplicitFilterStateChange,
    ],
  );

  const queryFilter = useSidebarFilterState(
    sessionsFilterConfig,
    newFilterOptions,
    queryFilterOptions,
  );

  // Create ref-based wrapper to avoid stale closure when queryFilter updates
  const queryFilterRef = useRef(queryFilter);
  queryFilterRef.current = queryFilter;

  const setFiltersWrapper = useCallback(
    (filters: FilterState) => queryFilterRef.current?.setFilterState(filters),
    [],
  );

  const searchRegistry = sessionsFieldRegistry(sessionsFilterConfig);
  const observedOptions = toObservedOptions(
    newFilterOptions,
    isSidebarFilterLoading,
  );

  const combinedFilterState = queryFilter.effectiveFilterState.concat(
    userIdFilter,
    dateRangeFilter,
  );

  const backendFilterState = transformFiltersForBackend(
    combinedFilterState,
    SESSION_COLUMN_TO_BACKEND_KEY,
    sessionsFilterConfig.columnDefinitions,
  );

  const payloadCount = {
    projectId,
    filter: backendFilterState,
    orderBy: null,
  };

  const payloadGetAll = {
    ...payloadCount,
    orderBy: orderByState,
    page: paginationState.pageIndex,
    limit: paginationState.pageSize,
  };

  const placeholderOptions = tablePlaceholderOptions({
    projectId,
    filter: queryFilter.effectiveFilterState.concat(userIdFilter),
    timeRange,
  });

  const sessionsV3 = api.sessions.all.useQuery(payloadGetAll, {
    ...placeholderOptions,
    enabled: !isV4,
    refetchOnWindowFocus: true,
  });
  const sessionsV4 = api.sessions.allFromEvents.useQuery(payloadGetAll, {
    ...placeholderOptions,
    enabled: isV4,
    refetchOnWindowFocus: true,
  });
  const sessions = isV4 ? sessionsV4 : sessionsV3;

  const sessionCountQueryV3 = api.sessions.countAll.useQuery(payloadCount, {
    ...placeholderOptions,
    enabled: !isV4,
    refetchOnWindowFocus: true,
  });
  const sessionCountQueryV4 = api.sessions.countAllFromEvents.useQuery(
    payloadCount,
    {
      ...placeholderOptions,
      enabled: isV4,
      refetchOnWindowFocus: true,
    },
  );
  const sessionCountQuery = isV4 ? sessionCountQueryV4 : sessionCountQueryV3;

  const addToQueueMutation = api.annotationQueueItems.createMany.useMutation({
    onMutate: () => ({ isV4 }),
    onSuccess: (data, variables, context) => {
      if (context && (variables.isBatchAction || data.createdCount > 0)) {
        capture("annotation_queues:item_added", {
          type: "session",
          source: "SessionTable",
          targetType: "session",
          objectType: "SESSION",
          queueCount: 1,
          isV4: context.isV4,
          ...(variables.isBatchAction ? {} : { itemCount: data.createdCount }),
        });
      }
      // oxlint-disable-next-line typescript/no-deprecated -- Queued off-screen annotation queue job with destination link.
      showSuccessToast({
        operation: "session.add_to_annotation_queue",
        title: "Sessions added to queue",
        description: `Selected sessions will be added to queue "${data.queueName}". This may take a minute.`,
        link: {
          href: `/project/${projectId}/annotation-queues/${data.queueId}`,
          text: `View queue "${data.queueName}"`,
        },
      });
    },
  });

  const { scoreColumns, isLoading: isColumnLoading } =
    useScoreColumns<SessionTableRow>({
      projectId,
      scoreColumnKey: "scores",
      fromTimestamp: dateRange?.from,
      filter: scoreFilters.forSessions(),
    });

  const sessionMetricsV3 = api.sessions.metrics.useQuery(
    {
      projectId,
      sessionIds: sessionsV3.data?.sessions.map((s) => s.id) ?? [],
    },
    {
      ...placeholderOptions,
      enabled: sessionsV3.data !== undefined && !isV4,
      refetchOnWindowFocus: true,
    },
  );

  const sessionMetricsV4 = api.sessions.metricsFromEvents.useQuery(
    {
      projectId,
      sessionIds: sessionsV4.data?.sessions.map((s) => s.id) ?? [],
      queryFromTimestamp: dateRange?.from ?? null,
    },
    {
      ...placeholderOptions,
      enabled: sessionsV4.data !== undefined && isV4,
      refetchOnWindowFocus: true,
    },
  );

  const sessionMetrics = isV4 ? sessionMetricsV4 : sessionMetricsV3;

  type SessionCoreOutput = RouterOutput["sessions"]["all"]["sessions"][number];
  type SessionMetricOutput = RouterOutput["sessions"]["metrics"][number];

  const sessionRowData = useMemo(
    () =>
      joinSessionCoreAndMetrics<SessionCoreOutput, SessionMetricOutput>(
        sessions.data?.sessions,
        sessionMetrics.data,
      ),
    [sessions.data?.sessions, sessionMetrics.data],
  );

  const totalCount = sessionCountQuery.data?.totalCount ?? null;
  useEffect(() => {
    if (sessions.isSuccess) {
      setDetailPageList(
        "sessions",
        sessions.data.sessions.map((t) => ({ id: t.id })),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions.isSuccess, sessions.data]);

  const { selectActionColumn } = TableSelectionManager<SessionTableRow>({
    projectId,
    tableName: "sessions",
    setSelectedRows,
    setSelectAll,
  });

  const handleAddToAnnotationQueue = async ({
    projectId,
    targetId,
  }: {
    projectId: string;
    targetId: string;
  }) => {
    const selectedSessionIds = Object.keys(selectedRows).filter((sessionId) =>
      sessions.data?.sessions.map((t) => t.id).includes(sessionId),
    );

    await addToQueueMutation.mutateAsync({
      projectId,
      objectIds: selectedSessionIds,
      objectType: AnnotationQueueObjectType.SESSION,
      queueId: targetId,
      isBatchAction: selectAll,
      query: {
        filter: backendFilterState,
        orderBy: orderByState,
      },
    });
    setSelectedRows({});
  };

  const tableActions: TableAction[] = [
    {
      id: ActionId.SessionAddToAnnotationQueue,
      type: BatchActionType.Create,
      label: "Add to Annotation Queue",
      description: "Add selected sessions to an annotation queue.",
      targetLabel: "Annotation Queue",
      execute: handleAddToAnnotationQueue,
      accessCheck: {
        scope: "annotationQueues:CUD",
      },
    },
  ];

  const sessionDetailPath = (sessionId: string) =>
    `/project/${projectId}/sessions/${encodeURIComponent(sessionId)}`;

  const handleRowClick = (row: SessionTableRow) => {
    // A row with an empty id has no detail page, and the ID cell renders no
    // link for it either.
    if (!row.id) return;
    if (useSessionPeek) {
      openPeek(row.id, undefined, { queryParams: { traceView: "messages" } });
      return;
    }
    router.push(sessionDetailPath(row.id));
  };

  const columns: LangfuseColumnDef<SessionTableRow>[] = [
    selectActionColumn,
    createLinkTableColumn<SessionTableRow>({
      accessorKey: "id",
      header: "ID",
      size: 200,
      isFixedPosition: true,
      getCell: (value) => {
        if (!value || typeof value !== "string") return undefined;

        return {
          type: "link",
          props: {
            path: sessionDetailPath(value),
            value,
            onClick: useSessionPeek
              ? (event) => {
                  if (
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  openPeek(value, undefined, {
                    queryParams: { traceView: "messages" },
                  });
                }
              : undefined,
          },
        };
      },
      enableSorting: true,
    }),
    createDateTableColumn<SessionTableRow>({
      accessorKey: "createdAt",
      header: "Created At",
      size: 150,
      enableHiding: true,
      enableSorting: true,
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorKey: "sessionDuration",
      header: "Duration",
      size: 130,
      enableHiding: true,
      formatter: (value) => formatIntervalSeconds(value),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
      enableSorting: true,
    }),
    createTagTableColumn<SessionTableRow>({
      accessorKey: "environment",
      header: "Environment",
      size: 150,
      enableHiding: true,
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
    createLinkListTableColumn<SessionTableRow>({
      accessorKey: "userIds",
      enableColumnFilter: !omittedFilter.includes("userIds"),
      header: "User IDs",
      size: 200,
      enableHiding: true,
      getCell: (userIds) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!userIds?.length) return undefined;

        return userIds.map((userId) => ({
          path: `/project/${projectId}/users/${encodeURIComponent(userId)}`,
          value: userId,
        }));
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorKey: "countTraces",
      header: "Traces",
      size: 100,
      headerTooltip: {
        description: "The number of traces in the session.",
      },
      enableHiding: true,
      enableSorting: true,
      formatter: (value) =>
        formatNumber(value, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorFn: (row) => row.inputCost?.toNumber(),
      id: "inputCost",
      header: "Input Cost",
      size: 110,
      enableHiding: true,
      defaultHidden: true,
      enableSorting: true,
      formatter: (value) => formatUsd(value),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorFn: (row) => row.outputCost?.toNumber(),
      id: "outputCost",
      header: "Output Cost",
      size: 110,
      enableHiding: true,
      enableSorting: true,
      defaultHidden: true,
      formatter: (value) => formatUsd(value),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorFn: (row) => row.totalCost?.toNumber(),
      id: "totalCost",
      header: "Total Cost",
      size: 110,
      enableHiding: true,
      enableSorting: true,
      formatter: (value) => formatUsd(value),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorKey: "inputTokens",
      header: "Input Tokens",
      size: 110,
      enableHiding: true,
      defaultHidden: true,
      enableSorting: true,
      formatter: (value) =>
        formatNumber(value, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorKey: "outputTokens",
      header: "Output Tokens",
      size: 110,
      enableHiding: true,
      defaultHidden: true,
      enableSorting: true,
      formatter: (value) =>
        formatNumber(value, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createNumberTableColumn<SessionTableRow>({
      accessorKey: "totalTokens",
      header: "Total Tokens",
      size: 110,
      enableHiding: true,
      defaultHidden: true,
      enableSorting: true,
      formatter: (value) =>
        formatNumber(value, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }),
      getValue: (value) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };
        if (!value) return undefined;

        return value;
      },
    }),
    createTokenUsageTableColumn<SessionTableRow, number | undefined>({
      id: "usage",
      accessorFn: (row) => row.totalTokens,
      header: "Usage",
      size: 220,
      enableHiding: true,
      enableSorting: true,
      getCell: (_value, { row }) => {
        if (!sessionMetrics.isSuccess) return { type: "loading" };

        return {
          type: "usage",
          inputUsage: Number(row.original.inputTokens ?? 0),
          outputUsage: Number(row.original.outputTokens ?? 0),
          totalUsage: Number(row.original.totalTokens ?? 0),
        };
      },
    }),
    {
      accessorKey: "traceTags",
      id: "traceTags",
      header: "Trace Tags",
      size: 250,
      enableHiding: true,
      defaultHidden: true,
      loadingCell: <div className="bg-skeleton h-4 w-1/2 rounded-md" />,
      cell: ({ row }) => {
        const value: SessionTableRow["traceTags"] = row.getValue("traceTags");
        if (!sessionMetrics.isSuccess) {
          return <div className="bg-skeleton h-4 w-1/2 rounded-md" />;
        }
        return (
          value &&
          value.length > 0 && (
            <SessionTraceTags tags={value} fallbackCompact={compactRows} />
          )
        );
      },
    },
  ];

  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<SessionTableRow>("sessionsColumnVisibility", columns);

  const [columnOrder, setColumnOrder] = useColumnOrder<SessionTableRow>(
    "sessionsColumnOrder",
    columns,
  );

  const selectedSessionIds = useMemo(
    () =>
      Object.keys(selectedRows).filter((sessionId) =>
        sessions.data?.sessions.map((s) => s.id).includes(sessionId),
      ),
    [selectedRows, sessions.data?.sessions],
  );

  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.Sessions,
    projectId,
    stateUpdaters: {
      setOrderBy: setOrderByState,
      setFilters: (filters) =>
        queryFilterRef.current.setFilterState(filters, {
          origin: "saved_view",
        }),
      setExpandedFilters: queryFilter.onExpandedChange,
      setColumnOrder: setColumnOrder,
      setColumnVisibility: setColumnVisibility,
    },
    validationContext: {
      columns,
      filterColumnDefinition: sessionsFilterConfig.columnDefinitions,
      expandableFilterColumns: sessionsFilterConfig.facets.map(
        (facet) => facet.column,
      ),
    },
    currentFilterState: queryFilter.explicitFilterState,
    currentExpandedFilters: queryFilter.expanded,
    onViewSelected: () => {
      setPaginationState({ ...paginationState, pageIndex: 0 });
      setSelectedRows({});
      setSelectAll(false);
    },
  });
  viewControllersRef.current = viewControllers;

  const handleOrderByChange: typeof setOrderByState = (next) => {
    viewControllers.handleUserStateChange(orderByState, next);
    setOrderByState(next);
  };
  const handleColumnOrderChange: typeof setColumnOrder = (update) => {
    const next = typeof update === "function" ? update(columnOrder) : update;
    viewControllers.handleUserStateChange(columnOrder, next);
    setColumnOrder(next);
  };
  const handleColumnVisibilityChange: typeof setColumnVisibility = (update) => {
    const next =
      typeof update === "function" ? update(columnVisibility) : update;
    viewControllers.handleUserStateChange(columnVisibility, next);
    setColumnVisibility(next);
  };

  return (
    <DataTableControlsProvider tableName={sessionsFilterConfig.tableName}>
      <div className="flex h-full w-full flex-col">
        {showControlsInPageHeader && (
          <TableHeaderControls
            timeRange={timeRange}
            setTimeRange={setTimeRange}
          />
        )}
        <StickySearchableTableFilterLayout
          search={
            <TableSearchBar
              spacing="page"
              size={showControlsInPageHeader ? "large" : "default"}
              key={`${viewControllers.filterEditorResetKey}-${queryFilter.draftResetKey}`}
              isV4={isV4}
              filterState={queryFilter.searchBarFilterState}
              managedEnvironmentPolicy={
                queryFilter.managedEnvironmentPolicyConfig
              }
              setFilterState={setFiltersWrapper}
              projectId={projectId}
              tableName={sessionsFilterConfig.tableName}
              observed={observedOptions}
              erroredColumns={eventToolOptions.erroredColumns}
              retryingColumns={eventToolOptions.retryingColumns}
              onRetryColumn={eventToolOptions.retryColumn}
              registry={searchRegistry}
            />
          }
          toolbar={
            <DataTableToolbar
              className="px-3"
              rowClassName="my-1"
              filterState={queryFilter.explicitFilterState}
              actionButtons={[
                hasBatchExportAccess ? (
                  <BatchExportTableButton
                    {...{
                      projectId,
                      filterState: backendFilterState,
                      orderByState,
                    }}
                    tableName={BatchExportTableName.Sessions}
                    key="batchExport"
                  />
                ) : null,
              ]}
              columns={columns}
              columnVisibility={columnVisibility}
              setColumnVisibility={handleColumnVisibilityChange}
              columnOrder={columnOrder}
              setColumnOrder={handleColumnOrderChange}
              viewConfig={{
                tableName: TableViewPresetTableName.Sessions,
                projectId,
                controllers: viewControllers,
              }}
              timeRange={showControlsInPageHeader ? undefined : timeRange}
              setTimeRange={showControlsInPageHeader ? undefined : setTimeRange}
              columnsWithCustomSelect={["userIds"]}
              rowHeight={rowHeight}
              setRowHeight={setRowHeight}
              customRowHeight={customRowHeightMenu(rowHeights)}
            />
          }
        >
          <DataTableControls
            // Remount the sidebar when the saved view changes so the new view's filters replace any stale draft UI state.
            key={viewControllers.filterEditorResetKey}
            queryFilter={queryFilter}
          />

          <div className="flex flex-1 flex-col overflow-hidden">
            <TableActionMenu
              projectId={projectId}
              actions={tableActions}
              tableName={BatchExportTableName.Sessions}
              selectionScope="crossPage"
              selection={{
                selectAll,
                onSelectAll: () => setSelectAll(true),
                selectedCount: selectedSessionIds.length,
                pageSelectedCount: selectedSessionIds.length,
                pageSize: paginationState.pageSize,
                pageIndex: paginationState.pageIndex,
                totalCount,
                hasNextPage: false,
                isApproximate: false,
              }}
              onClearSelection={() => {
                setSelectedRows({});
                setSelectAll(false);
              }}
            >
              {(selectionBar) => (
                <DataTable
                  selectionBar={selectionBar}
                  tableName="sessions"
                  columns={columns}
                  data={
                    sessions.isPending || isViewLoading
                      ? { isLoading: true, isError: false }
                      : sessions.isError
                        ? {
                            isLoading: false,
                            isError: true,
                            error: sessions.error.message,
                          }
                        : {
                            isLoading: false,
                            isError: false,
                            data: sessionRowData.rows?.map<SessionTableRow>(
                              (session) => {
                                return {
                                  id: session.id,
                                  createdAt: session.createdAt,
                                  userIds: session.userIds,
                                  countTraces: session.countTraces,
                                  sessionDuration: session.sessionDuration,
                                  inputCost: session.inputCost,
                                  outputCost: session.outputCost,
                                  totalCost: session.totalCost,
                                  inputTokens: session.promptTokens,
                                  outputTokens: session.completionTokens,
                                  totalTokens: session.totalTokens,
                                  traceTags: session.traceTags,
                                  environment: session.environment,
                                  scores: session.scores,
                                };
                              },
                            ),
                          }
                  }
                  pagination={{
                    totalCount,
                    onChange: setPaginationState,
                    state: paginationState,
                    options: TRACING_PAGE_SIZE_OPTIONS,
                  }}
                  setOrderBy={handleOrderByChange}
                  orderBy={orderByState}
                  columnVisibility={columnVisibility}
                  onColumnVisibilityChange={handleColumnVisibilityChange}
                  columnOrder={columnOrder}
                  onColumnOrderChange={handleColumnOrderChange}
                  rowSelection={selectedRows}
                  highlightAllRows={selectAll}
                  setRowSelection={setSelectedRows}
                  help={{
                    description:
                      "A session is a collection of related traces, such as a conversation or thread. To begin, add a sessionId to the trace.",
                    href: "https://langfuse.com/docs/observability/features/sessions",
                  }}
                  rowHeight={rowHeight}
                  customRowHeightPx={rowHeights.activeHeightPx}
                  onCustomRowHeightChange={rowHeights.setCustomPx}
                  onSelectRowHeight={setRowHeight}
                  onRowClick={handleRowClick}
                />
              )}
            </TableActionMenu>
          </div>
        </StickySearchableTableFilterLayout>
      </div>
      {useSessionPeek && !isPeekHeld && (
        <TablePeekViewSessionDetail
          projectId={projectId}
          tableName="sessions"
          isV4={isV4}
          detailNavigationKey="sessions"
          closePeek={closePeek}
          expandPeek={expandPeek}
          resolveDetailNavigationPath={resolveDetailNavigationPath}
        />
      )}
    </DataTableControlsProvider>
  );
}
