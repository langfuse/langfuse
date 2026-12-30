import { withAgentFilter } from "@/src/features/agents/lib/agentLinks";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import { isTrpcNotFoundError } from "@/src/features/dashboard/lib/formatDashboardError";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import {
  resolveWidgetRenderVersion,
  validateQuery,
  type QueryType,
  type metricAggregations,
  type views,
} from "@langfuse/shared/query";
import { type z } from "zod";
import {
  type ChartProps,
  type DataPoint,
  type WidgetBarSelection,
} from "@/src/features/widgets/chart-library/chart-props";
import { type FilterState, type OrderByState } from "@langfuse/shared";
import { buildWidgetQuery } from "@/src/features/widgets/fns/buildWidgetQuery";
import { dashboardWidgetEditorPath } from "@/src/features/widgets/fns/dashboardWidgetEditorPath";
import {
  getWidgetRowLimit,
  toWidgetChartDataPoints,
  toWidgetRenderChartConfig,
} from "@/src/features/widgets/fns/widgetChartProps";
import {
  Check,
  PencilIcon,
  TrashIcon,
  CopyIcon,
  CopyPlusIcon,
  FileJsonIcon,
  DownloadIcon,
  TableIcon,
} from "@langfuse/icons";
import { useRouter } from "next/router";
import {
  buildTableFilterHref,
  buildViewAsTableHint,
} from "@/src/features/dashboard/lib/buildTableFilterHref";
import {
  barBreakdownLinks,
  buildBarObservationsHref,
} from "@/src/features/dashboard/lib/buildBarObservationsHref";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { downloadChartDataCsv } from "@/src/features/widgets/chart-library/downloadChartDataCsv";
import {
  buildWidgetExport,
  downloadWidgetJson,
  type WidgetExportSource,
} from "@/src/features/widgets/utils/import-export-utils";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { useCaptureWidgetHighCardinalityError } from "@/src/features/widgets/hooks/useWidgetQueryErrorCapture";
import {
  mergeWidgetAndDashboardFilters,
  shouldUseWidgetSSE,
  sanitizePivotTableDefaultSort,
  getWidgetMetricPresentation,
  getWidgetMissingBucketValue,
} from "@/src/features/widgets/utils";
import type { ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import {
  useScheduledDashboardExecuteQuery,
  useDashboardAgentScope,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { CopyWidgetDialog } from "@/src/features/widgets/components/CopyWidgetDialog";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { InvalidWidgetCard } from "./InvalidWidgetCard";
import { SavedWidgetCard } from "./SavedWidgetCard";
import { WidgetChartCard } from "./WidgetChartCard";
import { getWidgetChartQueryState } from "../fns/getWidgetChartQueryState";

export interface WidgetPlacement {
  id: string;
  widgetId: string;
  x: number;
  y: number;
  x_size: number;
  y_size: number;
  type: "widget";
}

export function DashboardWidget(
  props: Parameters<typeof ClassicDashboardWidget>[0] & {
    onContentHeightChange?: (
      placementId: string,
      height: number | null,
    ) => void;
    /** Tells the grid whether this card is a text card, which may be one row tall. */
    onTextCardChange?: (placementId: string, isTextCard: boolean) => void;
  },
) {
  const canEdit = useHasProjectAccess({
    projectId: props.projectId,
    scope: "dashboards:CUD",
  });
  const widget = api.dashboardWidgets.get.useQuery(
    { projectId: props.projectId, widgetId: props.placement.widgetId },
    {
      enabled: Boolean(props.projectId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );
  if (widget.isPending)
    return (
      <WidgetChartCard
        title="Loading widget"
        content={{ type: "loading", progress: { type: "spinner" } }}
      />
    );
  if (widget.isError && isTrpcNotFoundError(widget.error)) {
    const canRemove =
      canEdit &&
      !props.readOnly &&
      (props.dashboardOwner === "PROJECT" ||
        Boolean(props.onLockedEditAttempt));
    const handleRemove = () => props.onDeleteWidget(props.placement.id);

    return (
      <WidgetChartCard
        title="Widget unavailable"
        content={
          canRemove
            ? {
                type: "confirmation",
                title: "Widget not found",
                description:
                  "This widget was deleted or is no longer available.",
                actionLabel: "Remove from dashboard",
                onConfirm: handleRemove,
              }
            : {
                type: "error",
                title: "Widget not found",
                message: "This widget was deleted or is no longer available.",
              }
        }
        actions={
          canRemove
            ? {
                menu: [
                  {
                    id: "remove",
                    type: "item",
                    title: "Remove from dashboard",
                    icon: TrashIcon,
                    variant: "destructive",
                    onClick: handleRemove,
                  },
                ],
              }
            : undefined
        }
      />
    );
  }
  if (widget.isError && !widget.data) {
    return (
      <WidgetChartCard
        title="Widget unavailable"
        content={{
          type: "error",
          title: "Couldn't load widget",
          message: "Please try again.",
          onRetry: () => {
            widget.refetch();
          },
        }}
      />
    );
  }
  if (widget.data?.invalid)
    return (
      <InvalidWidgetCard
        name={widget.data.name}
        onRemove={
          canEdit && !props.readOnly && props.dashboardOwner === "PROJECT"
            ? () => props.onDeleteWidget(props.placement.id)
            : undefined
        }
      />
    );
  if (widget.data?.definition)
    return (
      <SavedWidgetCard
        {...props}
        widget={{ ...widget.data, definition: widget.data.definition }}
      />
    );
  return <ClassicDashboardWidget {...props} />;
}

function getCopyWidgetTitle(status: "idle" | "copied" | "failed"): string {
  if (status === "copied") return "Copied";
  if (status === "failed") return "Couldn't copy";
  return "Copy widget";
}

function ClassicDashboardWidget({
  projectId,
  dashboardId,
  chartSync,
  readPath,
  placement,
  dateRange,
  filterState,
  onDeleteWidget,
  dashboardOwner,
  schedulerId,
  onLockedEditAttempt,
  readOnly,
  showDuplicateButton = false,
  onDuplicateWidget,
}: {
  projectId: string;
  dashboardId: string;
  chartSync: ChartProps["sync"];
  /** Resolved by the page controller — the widget must not guess the version. */
  readPath: ResolvedReadPath;
  placement: WidgetPlacement;
  dateRange: { from: Date; to: Date } | undefined;
  filterState: FilterState;
  onDeleteWidget: (tileId: string) => void;
  dashboardOwner: "LANGFUSE" | "PROJECT";
  schedulerId?: string;
  /**
   * Present on Langfuse-managed (read-only) dashboards: edit affordances stay
   * visible and any edit attempt routes here (clone-first flow) instead of
   * mutating.
   */
  onLockedEditAttempt?: () => void;
  /** Pure viewing surface (e.g. Home): render no edit affordances. */
  readOnly?: boolean;
  /**
   * Clones this widget (new widget row seeded from `widget`) next to this
   * tile. Passed only on editable (non-locked) dashboards.
   */
  showDuplicateButton?: boolean;
  onDuplicateWidget?: (
    anchor: WidgetPlacement,
    widget: WidgetExportSource,
  ) => void;
}) {
  const router = useRouter();
  const agentScope = useDashboardAgentScope();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const {
    copy: copyToClipboard,
    copyStatus,
    isCopied,
  } = useCopyToClipboard({ successDuration: 2_000 });
  const isV4 = readPath === "v4";
  const widget = api.dashboardWidgets.get.useQuery(
    {
      widgetId: placement.widgetId,
      projectId,
    },
    {
      enabled: Boolean(projectId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
      select: (widget) => (widget.invalid ? null : widget),
    },
  );
  const metricsVersion = resolveWidgetRenderVersion({
    shape: {
      view: widget.data?.view ?? "traces",
      dimensions: widget.data?.dimensions ?? [],
      measures:
        widget.data?.metrics.map((metric) => ({ measure: metric.measure })) ??
        [],
      filters: widget.data?.filters ?? [],
    },
    persistedMinVersion: widget.data?.minVersion,
    newestReadableVersion: isV4 ? "v2" : "v1",
  });
  const hasRbacCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });
  const hasCUDAccess = hasRbacCUDAccess && dashboardOwner !== "LANGFUSE";
  // Langfuse-managed dashboard, but the user could edit a clone: show the
  // same edit affordances and route attempts through the clone-first flow.
  const isLockedEditable =
    hasRbacCUDAccess &&
    dashboardOwner === "LANGFUSE" &&
    Boolean(onLockedEditAttempt);

  // Initialize sort state for pivot tables
  const defaultSort =
    widget.data?.chartConfig.type === "PIVOT_TABLE"
      ? sanitizePivotTableDefaultSort(widget.data.chartConfig.defaultSort, {
          dimensions: widget.data.dimensions,
          metrics: widget.data.metrics,
        })
      : undefined;

  const [sortState, setSortState] = useState<OrderByState | null>(() => {
    return defaultSort || null;
  });
  const [retryCount, setRetryCount] = useState(0);
  const [isCopyDialogOpen, setIsCopyDialogOpen] = useState(false);

  // Apply defaultSort when it becomes available (after widget data loads)
  // but only if user hasn't interacted yet
  useEffect(() => {
    if (defaultSort && sortState === null) {
      setSortState(defaultSort);
    }
  }, [defaultSort, sortState]);

  const updateSort = useCallback((newSort: OrderByState | null) => {
    setSortState(newSort);
  }, []);

  const widgetQuery: QueryType = useMemo(() => {
    const fromTimestamp = dateRange
      ? dateRange.from
      : new Date(new Date().getTime() - 1000);
    const toTimestamp = dateRange ? dateRange.to : new Date();
    const view = (widget.data?.view as z.infer<typeof views>) ?? "traces";

    return buildWidgetQuery({
      widget: {
        view,
        chartType: widget.data?.chartType ?? "LINE_TIME_SERIES",
        chartConfig: widget.data?.chartConfig ?? { type: "LINE_TIME_SERIES" },
        metrics: widget.data?.metrics ?? [],
        dimensions: widget.data?.dimensions ?? [],
      },
      // A widget's own environment filter overrides the dashboard's global
      // environment selector; other dashboard-global filters still merge in
      // (see mergeWidgetAndDashboardFilters).
      filters: mergeWidgetAndDashboardFilters({
        view,
        widgetFilters: widget.data?.filters ?? [],
        dashboardFilters: filterState,
      }),
      fromTimestamp,
      toTimestamp,
      sortState,
      version: metricsVersion,
    });
  }, [widget.data, filterState, dateRange, sortState, metricsVersion]);

  const queryValidation = useMemo(
    () =>
      widget.data
        ? validateQuery(widgetQuery, metricsVersion)
        : ({ valid: true } as const),
    [widgetQuery, metricsVersion, widget.data],
  );
  useCaptureWidgetHighCardinalityError({
    validation: queryValidation,
    surface: "dashboard_tile",
    chartType: widget.data?.chartType,
    isV4: metricsVersion === "v2",
  });
  const queryResult = useScheduledDashboardExecuteQuery(
    {
      projectId,
      version: metricsVersion,
      query: widgetQuery,
    },
    {
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      queryId: `${schedulerId ?? `dashboard-widget:${placement.id}`}:execute`,
      meta: {
        silentAllErrors: true,
      },
      refreshKey: retryCount,
      useSSE: shouldUseWidgetSSE({
        isV4Enabled: isV4,
        version: metricsVersion,
      }),
      enabled:
        !widget.isPending && Boolean(widget.data) && queryValidation.valid,
    },
  );

  const usesBackendProgress = shouldUseWidgetSSE({
    isV4Enabled: isV4,
    version: metricsVersion,
  });
  const loadingStateLayout = (() => {
    if (placement.y_size <= 2) {
      return "tight";
    }
    if (placement.x_size <= 4) {
      return "compact";
    }
    return "default";
  })();
  const { chartLoadingState, loadingProgress } = getWidgetChartQueryState({
    ...queryResult,
    usesBackendProgress,
  });
  const handleRetry = useCallback(() => {
    setRetryCount((current) => current + 1);
  }, []);

  // Keep the last settled rows while the next range loads so the chart does
  // not flash a skeleton or an empty state between the drag and the zoom.
  const settledRowsRef = useRef(queryResult.data);
  if (!queryResult.isPending && !queryResult.isError) {
    settledRowsRef.current = queryResult.data;
  }
  const chartRows =
    queryResult.isPending && settledRowsRef.current !== undefined
      ? settledRowsRef.current
      : queryResult.data;
  const transformedData = useMemo<DataPoint[]>(
    () =>
      widget.data && chartRows
        ? toWidgetChartDataPoints(widget.data, chartRows)
        : [],
    [chartRows, widget.data],
  );

  const chartPresentation = useMemo(() => {
    if (!widget.data) {
      return undefined;
    }

    if (widget.data.chartType === "PIVOT_TABLE") {
      return undefined;
    }

    const metric = widget.data.metrics[0];
    if (!metric) {
      return undefined;
    }

    return getWidgetMetricPresentation({
      metric,
      view: widget.data.view,
      version: metricsVersion,
    });
  }, [metricsVersion, widget.data]);

  // Memoize the Chart's config/chartConfig objects so the scheduler's page
  // re-renders don't hand Chart fresh literals every tick (transformedData is
  // already memoized) — letting Chart's React.memo bail. (LFE-10549)
  const chartConfigForRender = useMemo(
    () =>
      widget.data
        ? toWidgetRenderChartConfig(widget.data, {
            version: metricsVersion,
            defaultSort,
          })
        : undefined,
    [widget.data, metricsVersion, defaultSort],
  );

  const chartMetricConfig = useMemo(
    () =>
      chartPresentation
        ? { metric: { label: chartPresentation.label } }
        : undefined,
    [chartPresentation],
  );

  // "View as table" navigation: the widget's own filters (config + dashboard
  // global) translated to the traces/observations table's applicable filters,
  // plus the widget's time range. Filters the table can't express are dropped
  // (surfaced as a hint), never errored. The widget-filter merge mirrors the
  // query build above via mergeWidgetAndDashboardFilters, so the environment
  // override applies here too: a widget with its own environment filter must
  // deep-link to a table scoped to ITS environment, not one carrying both the
  // widget's and the dashboard selector's contradictory environment filters
  // (which the table treats as applicable → empty table). (LFE-14333)
  // buildTableFilterHref maps to view space again internally; that re-map is
  // idempotent for the already-canonical columns this helper returns
  // (isCanonicalViewFilterColumn short-circuits them), so no filter is
  // double-mapped or dropped.
  const tableView = useMemo(() => {
    const view = widget.data?.view;
    // No data table lists billing ledger rows.
    if (!view || view === "billable-units") return undefined;
    if (
      agentScope &&
      (metricsVersion !== "v2" || widgetQuery.view !== "observations")
    )
      return undefined;
    const mergedFilters = mergeWidgetAndDashboardFilters({
      view: view as z.infer<typeof views>,
      widgetFilters: widget.data?.filters ?? [],
      dashboardFilters: filterState,
    });
    const target = buildTableFilterHref(
      projectId,
      view as z.infer<typeof views>,
      mergedFilters,
      dateRange,
      readPath,
    );
    return { ...target, href: withAgentFilter(target.href, agentScope) };
  }, [
    projectId,
    widget.data,
    filterState,
    dateRange,
    readPath,
    agentScope,
    metricsVersion,
    widgetQuery.view,
  ]);

  const handleViewAsTable = () => {
    if (!tableView) return;
    capture("dashboard:widget_view_as_table", {
      widget_id: placement.widgetId,
      dashboard_id: dashboardId,
      view: widget.data?.view,
      filters_not_applicable: tableView.notApplicable.size,
      filters_dropped_for_length: tableView.droppedForLength,
    });
    router.push(tableView.href);
  };

  // Hint combines both reasons a widget filter can be missing from the table:
  // dimensions the table can't express AND applicable filters dropped to keep
  // the ?filter= URL within budget. A length-drop must never be silent.
  const viewAsTableHint = useMemo(
    () => (tableView ? buildViewAsTableHint(tableView) : null),
    [tableView],
  );

  const handleEdit = () => {
    router.push(
      dashboardWidgetEditorPath({
        projectId,
        widgetId: placement.widgetId,
        dashboardId,
        dateRange,
      }),
    );
  };

  const copyMutation = api.dashboardWidgets.copyToProject.useMutation({
    onSuccess: (data) => {
      capture("dashboard:widget_copied_to_project", {
        source_widget_id: placement.widgetId,
        new_widget_id: data.widgetId,
        dashboard_id: dashboardId,
      });
      utils.dashboard.getDashboard.invalidate().then(() => {
        router.push(
          dashboardWidgetEditorPath({
            projectId,
            widgetId: data.widgetId,
            dashboardId,
            dateRange,
          }),
        );
      });
    },
    onError: (e) => {
      showErrorToast(
        "Failed to clone widget",
        e.message,
        classifyTrpcToastError(e, "widget.clone"),
      );
    },
  });
  const handleCopy = () => {
    copyMutation.mutate({
      projectId,
      widgetId: placement.widgetId,
      dashboardId: router.query.dashboardId as string,
      placementId: placement.id,
    });
  };

  const handleDelete = () => {
    if (isLockedEditable) {
      // The clone-first dialog is the confirmation on locked dashboards.
      onDeleteWidget(placement.id);
      return;
    }
    if (onDeleteWidget && confirm("Please confirm deletion")) {
      onDeleteWidget(placement.id);
    }
  };

  if (widget.isPending) {
    // Built-in widgets have a subtitle even before their definition is available.
    return (
      <WidgetChartCard
        title="Loading widget"
        description={dashboardOwner === "LANGFUSE" ? "\u00a0" : undefined}
        content={{ type: "loading", progress: { type: "spinner" } }}
      />
    );
  }

  if (!widget.data) {
    return (
      <WidgetChartCard
        title="Widget unavailable"
        content={{
          type: "error",
          message: widget.error?.message ?? "Widget not found",
        }}
      />
    );
  }

  const widgetData = widget.data;
  const widgetView = widgetData.view as z.infer<typeof views>;
  const barChart =
    widgetData.chartType === "HORIZONTAL_BAR" ||
    widgetData.chartType === "VERTICAL_BAR" ||
    widgetData.chartType === "BAR_TIME_SERIES";
  const barField = widgetData.dimensions[0]?.field;
  const timeBars = widgetData.chartType === "BAR_TIME_SERIES";
  const barLinks =
    readPath === "v4" &&
    barChart &&
    widgetView !== "billable-units" &&
    !(
      agentScope &&
      (metricsVersion !== "v2" || widgetQuery.view !== "observations")
    ) &&
    (barField === undefined
      ? timeBars
      : barBreakdownLinks(widgetView, barField));
  const hrefForBar = (selection: WidgetBarSelection) => {
    const dimensions: Record<string, string | null> = {};
    if (!timeBars && barField) {
      dimensions[barField] =
        selection.dimension === undefined || selection.dimension === "n/a"
          ? null
          : selection.dimension;
    }
    if (timeBars && barField && selection.seriesId !== undefined) {
      dimensions[barField] =
        selection.seriesId === "n/a" ? null : selection.seriesId;
    }
    return buildBarObservationsHref({
      projectId,
      view: widgetView,
      filters: mergeWidgetAndDashboardFilters({
        view: widgetView,
        widgetFilters: widgetData.filters ?? [],
        dashboardFilters: filterState,
      }),
      dateRange,
      tableVersion: readPath,
      dimensions,
      time: timeBars ? selection.time : undefined,
      bucketTimes: timeBars
        ? transformedData.flatMap((point) =>
            point.time_dimension ? [point.time_dimension] : [],
          )
        : undefined,
    });
  };
  const openBar = (selection: WidgetBarSelection) => {
    if (!barLinks) return;
    const href = hrefForBar(selection);
    if (!href) return;
    capture("dashboard:block_interaction", {
      blockKind: "widget",
      action: "bar_open_records",
      isV4: true,
      chartType: widgetData.chartType,
      hasTimeBucket: Boolean(timeBars && selection.time),
      breakdownCount:
        barField && (!timeBars || selection.seriesId !== undefined) ? 1 : 0,
    });
    router.push(withAgentFilter(href, agentScope));
  };

  // Portable configuration of this widget, used by the copy / download /
  // duplicate menu actions.
  const widgetExportSource: WidgetExportSource = {
    name: widgetData.name,
    description: widgetData.description,
    view: widgetData.view,
    dimensions: widgetData.dimensions,
    metrics: widgetData.metrics.map((metric) => ({
      measure: metric.measure,
      agg: metric.agg as z.infer<typeof metricAggregations>,
    })),
    filters: widgetData.filters,
    chartType: widgetData.chartType,
    chartConfig: widgetData.chartConfig,
    minVersion: widgetData.minVersion,
    definition: widgetData.definition ?? undefined,
  };

  const duplicate =
    !readOnly && hasCUDAccess && onDuplicateWidget
      ? () => onDuplicateWidget(placement, widgetExportSource)
      : undefined;

  const handleCopyToClipboard = async () => {
    try {
      await copyToClipboard(
        JSON.stringify(buildWidgetExport(widgetExportSource), null, 2),
      );
      capture("dashboard:widget_copied_to_clipboard", {
        surface: "grid_menu",
        kind: "widget",
        widget_id: placement.widgetId,
        dashboard_id: dashboardId,
      });
    } catch {
      // Clipboard failure is reflected inline on the menu item.
    }
  };
  const copyItemTitle = getCopyWidgetTitle(copyStatus.kind);

  const handleDownloadJson = () => {
    downloadWidgetJson(widgetExportSource);
    capture("dashboard:widget_json_downloaded", {
      surface: "grid_menu",
      widget_id: placement.widgetId,
      dashboard_id: dashboardId,
    });
  };

  return (
    <>
      {isCopyDialogOpen && (
        <CopyWidgetDialog
          open={isCopyDialogOpen}
          onOpenChange={setIsCopyDialogOpen}
          widgetName={widgetData.name}
          onConfirm={handleCopy}
          isPending={copyMutation.isPending}
        />
      )}
      <div
        className={
          queryResult.isPending && settledRowsRef.current !== undefined
            ? "flex h-full min-h-0 min-w-0 flex-1 flex-col opacity-60"
            : "flex h-full min-h-0 min-w-0 flex-1 flex-col"
        }
        aria-busy={
          queryResult.isPending && settledRowsRef.current !== undefined
        }
      >
        <WidgetChartCard
          chartType={widgetData.chartType}
          title={widgetData.name}
          description={widgetData.description}
          content={(() => {
            if (!queryValidation.valid)
              return {
                type: "error",
                message: queryValidation.reason,
                layout: loadingStateLayout,
              };
            if (queryResult.isError)
              return {
                type: "error",
                layout: loadingStateLayout,
                message: chartLoadingState.hintText ?? "Query failed",
                onRetry: handleRetry,
              };
            if (queryResult.isPending && settledRowsRef.current === undefined)
              return {
                type: "loading",
                layout: loadingStateLayout,
                progress: loadingProgress,
                hintText: chartLoadingState.hintText,
              };
            return undefined;
          })()}
          actions={{
            draggable: !readOnly && (hasCUDAccess || isLockedEditable),
            buttons:
              !readOnly && (hasCUDAccess || isLockedEditable)
                ? [
                    {
                      id: "edit",
                      label: "Edit widget",
                      icon: PencilIcon,
                      onClick: () => {
                        if (isLockedEditable) {
                          onLockedEditAttempt?.();
                          return;
                        }
                        if (widgetData.owner === "PROJECT") {
                          handleEdit();
                          return;
                        }
                        capture("dashboard:widget_copy_first_open", {
                          widget_id: placement.widgetId,
                          dashboard_id: dashboardId,
                        });
                        setIsCopyDialogOpen(true);
                      },
                    },
                    ...(showDuplicateButton && duplicate
                      ? [
                          {
                            id: "duplicate",
                            label: "Duplicate widget",
                            icon: CopyPlusIcon,
                            onClick: duplicate,
                          },
                        ]
                      : []),
                  ]
                : [],
            menu: [
              ...(tableView
                ? [
                    {
                      type: "item" as const,
                      id: "view-as-table",
                      title: viewAsTableHint
                        ? `View as table (${viewAsTableHint.count} filter${viewAsTableHint.count === 1 ? "" : "s"} not shown in the table)`
                        : "View as table",
                      tooltip: viewAsTableHint?.title,
                      icon: TableIcon,
                      onClick: handleViewAsTable,
                    },
                    {
                      id: "table-separator",
                      type: "separator" as const,
                    },
                  ]
                : []),
              {
                type: "item",
                id: "copy",
                title: copyItemTitle,
                description:
                  copyStatus.kind === "failed"
                    ? "Clipboard unavailable"
                    : undefined,
                icon: isCopied ? Check : CopyIcon,
                onClick: () => {
                  handleCopyToClipboard();
                  return false;
                },
              },
              ...(!showDuplicateButton && duplicate
                ? [
                    {
                      type: "item" as const,
                      id: "clone",
                      title: "Clone",
                      icon: CopyPlusIcon,
                      onClick: duplicate,
                    },
                  ]
                : []),
              { id: "download-separator", type: "separator" },
              {
                type: "item",
                id: "download-json",
                title: "Download as JSON",
                icon: FileJsonIcon,
                onClick: handleDownloadJson,
              },
              {
                type: "item",
                id: "download-csv",
                title: "Download data as CSV",
                icon: DownloadIcon,
                disabled: queryResult.isPending
                  ? { reason: "Chart data is still loading" }
                  : undefined,
                onClick: () =>
                  downloadChartDataCsv(transformedData, widgetData.name),
              },
              ...(!readOnly && (hasCUDAccess || isLockedEditable)
                ? [
                    {
                      id: "delete-separator",
                      type: "separator" as const,
                    },
                    {
                      type: "item" as const,
                      id: "delete",
                      title: "Delete",
                      icon: TrashIcon,
                      variant: "destructive" as const,
                      onClick: handleDelete,
                    },
                  ]
                : []),
            ],
          }}
          data={transformedData}
          syncId={dashboardId}
          sync={chartSync}
          onBarSelect={barLinks ? openBar : undefined}
          onBarCanSelect={
            barLinks ? (selection) => hrefForBar(selection) !== null : undefined
          }
          config={chartMetricConfig}
          rowLimit={getWidgetRowLimit(widgetData.chartConfig)}
          chartConfig={chartConfigForRender}
          sortState={
            widgetData.chartType === "PIVOT_TABLE" ? sortState : undefined
          }
          onSortChange={
            widgetData.chartType === "PIVOT_TABLE" ? updateSort : undefined
          }
          metricFormatter={chartPresentation?.metricFormatter}
          missingValue={getWidgetMissingBucketValue(
            widgetData.metrics[0]?.agg ?? "count",
          )}
        />
      </div>
    </>
  );
}
