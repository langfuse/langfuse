import {
  widgetDefinitionSchema,
  toEditableWidgetDefinition,
} from "@langfuse/shared/dashboards";
/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useRouter } from "next/router";
import {
  api,
  reportTrpcErrorWithoutToast,
  shouldRetryResourceQuery,
} from "@/src/utils/api";
import { ErrorPage } from "@/src/components/ErrorPage";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import {
  formatDashboardActionError,
  isTrpcAccessError,
  isTrpcNotFoundError,
} from "@/src/features/dashboard/lib/formatDashboardError";
import {
  useReadPath,
  type ResolvedReadPath,
} from "@/src/features/events/hooks/useReadPath";

import { useDashboardFilterOptions } from "@/src/hooks/useDashboardFilterOptions";
import Page from "@/src/components/layouts/Page";
import { TimeRangePicker } from "@/src/components/date-picker";
import { DataHistoryNote } from "@/src/features/plan-locks/components/DataHistoryNote/DataHistoryNote";
import { EnvironmentSelect } from "@/src/features/dashboard/EnvironmentSelect";
import { FilterInput } from "@/src/components/design-system/fields/FilterInput/FilterInput";
import { normalizeFilterColumnNames } from "@/src/features/filters/lib/filter-transform";
import { useFilterBuilderAnalytics } from "@/src/features/filters/hooks/useFilterBuilderAnalytics";

import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import {
  buildDashboardPath,
  type FilterState,
  LANGFUSE_HOME_DASHBOARD_ID,
  type HomeDashboardPresetId,
  singleFilterList,
} from "@langfuse/shared";
import { Button } from "@/src/components/ui/button";
import {
  Copy,
  ClipboardPasteIcon,
  HomeIcon,
  Loader2,
  MoreVertical,
  PencilIcon,
  X,
} from "@langfuse/icons";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import {
  SelectWidgetDialog,
  type WidgetItem,
} from "@/src/features/widgets/components/SelectWidgetDialog";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { v4 as uuidv4 } from "uuid";
import { useDebounce } from "@/src/hooks/useDebounce";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  type DashboardPlacement,
  type WidgetDuplicateSurface,
} from "@/src/features/widgets/components/DashboardGrid";
import {
  parsePastedWidget,
  toWidgetCreateFields,
  type PastedWidgetParseResult,
  type WidgetExportSource,
} from "@/src/features/widgets/utils/import-export-utils";
import {
  compactAfterRemoval,
  pushDownForInsertion,
} from "@/src/features/widgets/utils/grid-placement";
import { useClipboardWidgetProbe } from "@/src/features/widgets/hooks/useClipboardWidgetProbe";

import { ConnectedCloneDashboardDialogController } from "@/src/features/dashboard/components/ConnectedCloneDashboardDialogController";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { ControlledDropdownMenu } from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { EditDialogDashboardContent } from "@/src/features/dashboard/components/EditDialogDashboardContent";
import { DialogController } from "@/src/components/ui/dialog";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { useDashboardUrlFilters } from "@/src/features/dashboard/hooks/useDashboardUrlFilters";
import { withoutQueryParam } from "@/src/features/dashboard/lib/dashboardUrlFilters";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  toAbsoluteTimeRange,
} from "@/src/utils/date-range-utils";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import {
  usePresetLockedOn,
  usePresetsFooterLock,
  useDataHistoryLock,
} from "@/src/features/plan-locks/hooks";
import { PresetLockFooter } from "@/src/features/plan-locks/components/PresetLockFooter/PresetLockFooter";
import { DashboardDefaultRangeFooter } from "@/src/features/dashboard/components/DashboardDefaultRangeFooter";
import { useEnvironmentFilterOptionsCache } from "@/src/hooks/use-environment-filter-options-cache";

import { useEnvironmentFilter } from "@/src/hooks/useEnvironmentFilter";
import { convertSelectedEnvironmentsToFilter } from "@/src/utils/environmentFilter";
import {
  DashboardQuerySchedulerProvider,
  getDashboardQuerySchedulerMaxConcurrent,
  getDashboardSchedulerResetKey,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import {
  isPasteablePlacementPayload,
  parseDashboardImport,
  parsePastedPreset,
  type ParsedDashboardImport,
} from "@/src/features/dashboard/utils/dashboard-import-export";
import { type PresetPlacement } from "@/src/features/widgets/components/PresetDashboardWidget";
import { readTextFromClipboard } from "@/src/utils/clipboard";
import { extractTransferFiles } from "@/src/components/editor/fileDropPaste";
import { Layer } from "@/src/components/design-system/Layer/Layer";
import { useDashboardDefinitionDraft } from "@/src/features/dashboard/hooks/useDashboardDefinitionDraft";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import {
  useForgetRecentView,
  useRecordRecentView,
} from "@/src/features/recent-views/useRecentViews";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";

import {
  CopyHomeWidgetDialogController,
  type CopyHomeWidgetRequest,
} from "@/src/features/dashboard-blocks/CopyHomeWidgetDialogController";
import { type PresetSelection } from "@/src/features/dashboard/components/home-preset-registry";
import { DashboardBlocksProvider } from "@/src/features/dashboard-blocks/DashboardBlocksProvider";
import { DashboardBlocksAddMenu } from "@/src/features/dashboard-blocks/DashboardBlocksAddMenu";
import { DashboardWidgetsGrid } from "@/src/features/dashboard-blocks/DashboardWidgetsGrid";

const WIDGET_FILTER_DEBOUNCE_MS = 600;

// Position for a tile inserted "next to" an anchor tile: same size,
// immediately to the right when that fits the 12-column grid, otherwise
// directly below the anchor. Collisions are resolved by the grid layout.
function placementNextTo(anchor: DashboardPlacement) {
  const fitsRight = anchor.x + anchor.x_size * 2 <= 12;
  return {
    x: fitsRight ? anchor.x + anchor.x_size : anchor.x,
    y: fitsRight ? anchor.y : anchor.y + anchor.y_size,
    x_size: anchor.x_size,
    y_size: anchor.y_size,
  };
}

// Controller: no widget query may fire before the session resolves the v3/v4
// read path — an unresolved session used to read as v3 and fire a wave of
// legacy-table queries that was thrown away once the session landed.
export default function DashboardDetailPage() {
  const route = useReadyRouteParams(["projectId", "dashboardId"]);
  const { readPath } = useReadPath();
  if (!route.ready) {
    return <RouteParamsPendingFallback />;
  }
  const { projectId, dashboardId } = route.params;
  if (readPath === "unknown") {
    return (
      <Page
        withPadding
        scrollable
        headerProps={{
          title: "Dashboard",
          breadcrumb: [
            { name: "Dashboards", href: `/project/${projectId}/dashboards` },
          ],
        }}
      >
        <div className="flex h-3/4 min-h-36 w-full items-center justify-center rounded-md">
          <div className="bg-skeleton h-full w-full rounded-md" />
        </div>
      </Page>
    );
  }
  return (
    <CopyHomeWidgetDialogController
      key={`${projectId}:${dashboardId}`}
      projectId={projectId}
      version={readPath === "v4" ? "v2" : "v1"}
    >
      {({ openDialog }) => (
        <DashboardDetailView
          projectId={projectId}
          dashboardId={dashboardId}
          readPath={readPath}
          copyHomeWidget={openDialog}
        />
      )}
    </CopyHomeWidgetDialogController>
  );
}

function DashboardDetailView({
  projectId,
  dashboardId,
  readPath,
  copyHomeWidget,
}: {
  projectId: string;
  dashboardId: string;
  readPath: ResolvedReadPath;
  copyHomeWidget: (request: CopyHomeWidgetRequest) => void;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const onFilterAnalyticsEvent = useFilterBuilderAnalytics("dashboard", false);

  const { addWidgetId } = router.query as { addWidgetId?: string };
  const mounted = useRef(true);
  // In-flight widget creation may finish after navigation. Its caller must
  // delete the new row rather than attach it to an abandoned dashboard draft.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const lookbackLimit = useEntitlementLimit("data-access-days");
  const presetLockedOn = usePresetLockedOn();
  const presetsFooterLock = usePresetsFooterLock();
  const isV4 = readPath === "v4";

  // Fetch dashboard data
  const dashboard = api.dashboard.getDashboard.useQuery(
    {
      projectId,
      dashboardId,
    },
    {
      enabled: Boolean(projectId) && Boolean(dashboardId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );
  useRecordRecentView(
    projectId,
    dashboard.data
      ? {
          kind: "dashboard",
          id: dashboardId,
          title: dashboard.data.name,
          href: buildDashboardPath({ projectId, dashboardId }),
        }
      : null,
  );
  useForgetRecentView(
    projectId,
    "dashboard",
    dashboardId,
    dashboard.isError && isTrpcNotFoundError(dashboard.error),
  );

  const hasRbacCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });
  const isLockedDashboard = dashboard.data?.owner === "LANGFUSE";
  const hasCUDAccess = hasRbacCUDAccess && !isLockedDashboard;

  // Langfuse-managed dashboards keep full edit affordances; edit attempts
  // route through the clone-first flow instead of mutating.
  const isLockedEditable = hasRbacCUDAccess && isLockedDashboard;

  // PostHog is the external system: report one view per dashboard once the
  // owner is known ("do the Langfuse-maintained templates get used?"). The
  // id ref dedupes Strict Mode double-mounts while still re-reporting on
  // client-side navigation between dashboards (same pattern as
  // dashboard:home_dashboard_viewed).
  const dashboardOwner = dashboard.data?.owner;
  const viewedDashboardRef = useRef<string | null>(null);
  useEffect(() => {
    if (!dashboardOwner || viewedDashboardRef.current === dashboardId) return;
    viewedDashboardRef.current = dashboardId;
    capture("dashboard:view", { dashboardId, owner: dashboardOwner });
  }, [capture, dashboardId, dashboardOwner]);

  // Access for cloning (independent of dashboard owner)
  const hasCloneAccess = hasRbacCUDAccess && isLockedDashboard;

  // gridResetKey remounts the grid to revert an attempted drag/resize when the
  // user cancels the clone-first flow.
  const [gridResetKey, setGridResetKey] = useState(0);

  // The `filter` query param is the shared view. Saved filters apply only when
  // that param is absent, and they change in the database only on Save.
  const savedFilters = dashboard.data?.filters;
  const { currentFilters, setCurrentFilters, clearUrlOverride } =
    useDashboardUrlFilters(savedFilters, { projectId, dashboardId });
  // Save's success handler can run after a later edit. Compare against the
  // filters captured at click time, not the normalized payload, so an edit
  // made while the request is in flight stays on screen.
  const filtersAtSaveRef = useRef<FilterState | null>(null);
  const currentFiltersRef = useRef(currentFilters);
  currentFiltersRef.current = currentFilters;
  // Widgets keep the filters from before an edit until the input pauses, so
  // typing a value does not query every widget once per character.
  const [heldFilters, setHeldFilters] = useState<FilterState | null>(null);
  const releaseHeldFilters = useDebounce(
    () => setHeldFilters(null),
    WIDGET_FILTER_DEBOUNCE_MS,
    false,
  );
  const widgetFilters = heldFilters ?? currentFilters;
  const handleFiltersChange = (filters: FilterState) => {
    setHeldFilters((held) => held ?? currentFilters);
    releaseHeldFilters();
    setCurrentFilters(filters);
  };

  // Date range state - use the hook for all date range logic
  const { timeRange, setTimeRange } = useDashboardDateRange({
    dashboardDefault: dashboard.data?.defaultDateRange,
  });
  const { setTimeRange: setUrlTimeRange } = useDashboardDateRange({
    persistAsDefault: false,
  });
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange) ?? undefined,
    [timeRange],
  );
  const dataHistoryLock = useDataHistoryLock(absoluteTimeRange?.from);

  const environmentOptionsState = useEnvironmentFilterOptionsCache({
    projectId,
    timeRange,
  });
  const environmentOptions = environmentOptionsState.environmentOptions.map(
    (value) => ({
      value,
    }),
  );

  // Dedicated environment selector, same as Home. The selection is a view
  // setting (persisted per project for this user), merged into the widget
  // filters but never written into the dashboard's saved filters.
  const { selectedEnvironments, setSelectedEnvironments } =
    useEnvironmentFilter(environmentOptionsState.environmentOptions, projectId);
  const setSelectedEnvironmentsDebounced = useDebounce(setSelectedEnvironments);
  const environmentFilter = useMemo(
    () =>
      convertSelectedEnvironmentsToFilter(
        ["environment"],
        selectedEnvironments,
      ),
    [selectedEnvironments],
  );
  const gridFilterState: FilterState = useMemo(
    () => [...widgetFilters, ...environmentFilter],
    [widgetFilters, environmentFilter],
  );

  // Check if current filters differ from saved filters
  const hasUnsavedFilterChanges = useMemo(() => {
    if (!savedFilters) return false;
    return JSON.stringify(currentFilters) !== JSON.stringify(savedFilters);
  }, [currentFilters, savedFilters]);

  const {
    definition: dashboardDefinition,
    definitionRef: dashboardDefinitionRef,
    applyDraft,
    clearDraftIfSaved,
  } = useDashboardDefinitionDraft(dashboard.data?.definition, hasCUDAccess);
  // The async flows below (paste/duplicate/import) commit a definition change
  // only after a network round-trip. They must compute it from this ref — the
  // definition as of NOW — not from the state captured when the handler
  // started, or a drag/delete/paste that landed during the await gets
  // silently discarded.

  // State for the widget selection dialog
  const [isWidgetDialogOpen, setIsWidgetDialogOpen] = useState(false);

  // Mutation for updating dashboard definition
  const updateDashboardDefinition =
    api.dashboard.updateDashboardDefinition.useMutation({
      // Saves are silent; the header shows a spinner while in flight.
      onSuccess: (updatedDashboard, variables) => {
        if (!variables.definition) return;
        if (!clearDraftIfSaved(variables.definition)) return;

        utils.dashboard.getDashboard.setData(
          {
            projectId: variables.projectId,
            dashboardId: variables.dashboardId,
          },
          (current) =>
            current ? { ...current, ...updatedDashboard } : current,
        );
      },
      onError: (error) => {
        showErrorToast(
          "Error updating dashboard",
          error.message,
          classifyTrpcToastError(error, "dashboard.update"),
        );
      },
    });

  // Which dashboard is shown on this project's Home (for the "Use as Home" action)
  const homePointer = api.dashboard.getHomeDashboard.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      retry: false,
      meta: { silentAllErrors: true },
    },
  );
  const isCurrentHome =
    (homePointer.data?.homeDashboardId ?? LANGFUSE_HOME_DASHBOARD_ID) ===
    dashboardId;

  const [actionError, setActionError] = useState<string | null>(null);

  const setHomeDashboard = api.dashboard.setHomeDashboard.useMutation({
    onSuccess: () => {
      setActionError(null);
      utils.dashboard.getHomeDashboard.invalidate();
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "dashboards");
      setActionError(
        formatDashboardActionError(
          error,
          "Couldn't update home dashboard. Please try again.",
        ),
      );
    },
  });

  // Mutation for renaming the dashboard inline from the page header
  const updateDashboardMetadata =
    api.dashboard.updateDashboardMetadata.useMutation({
      onSuccess: () => {
        utils.dashboard.invalidate();
      },
      onError: (error) => {
        utils.dashboard.getDashboard.invalidate({ projectId, dashboardId });
        showErrorToast(
          "Error renaming dashboard",
          error.message,
          classifyTrpcToastError(error, "dashboard.update"),
        );
      },
    });

  // The header shows the new name at once; a failed save refetches the old one.
  const renameDashboard = (name: string) => {
    const description = dashboard.data?.description ?? "";
    utils.dashboard.getDashboard.setData(
      { projectId, dashboardId },
      (current) => (current ? { ...current, name } : current),
    );
    updateDashboardMetadata.mutate({
      projectId,
      dashboardId,
      name,
      description,
    });
  };

  // Mutation for updating dashboard filters
  const updateDashboardFilters =
    api.dashboard.updateDashboardFilters.useMutation({
      onSuccess: (_updated, variables) => {
        const filters = singleFilterList.parse(variables.filters);
        utils.dashboard.getDashboard.setData(
          {
            projectId: variables.projectId,
            dashboardId: variables.dashboardId,
          },
          (current) => (current ? { ...current, filters } : current),
        );
        // Drop the URL override only when the view is still the one that was
        // saved. A newer edit keeps its param and stays unsaved.
        const unchangedSinceSave =
          filtersAtSaveRef.current !== null &&
          JSON.stringify(currentFiltersRef.current) ===
            JSON.stringify(filtersAtSaveRef.current);
        if (unchangedSinceSave) clearUrlOverride();
      },
      onError: (error) => {
        showErrorToast(
          "Error saving filters",
          error.message,
          classifyTrpcToastError(error, "dashboard_filters.update"),
        );
      },
    });

  const updateDefaultDateRange =
    api.dashboard.updateDashboardDefaultDateRange.useMutation({
      // Not optimistic: a cleared default must stay in the cache until the URL
      // carries the range, or the widgets would briefly query another one.
      onSuccess: (_result, { defaultDateRange }) => {
        utils.dashboard.getDashboard.setData(
          { projectId, dashboardId },
          (current) => (current ? { ...current, defaultDateRange } : current),
        );
      },
      // Shown next to the picker, which stays on screen when its popover closes.
      onError: (error) => reportTrpcErrorWithoutToast(error, "dashboards"),
    });

  const saveDefaultDateRange = (defaultDateRange: string | null) => {
    if (!hasCUDAccess) return;
    capture("dashboard:default_date_range_saved", {
      dashboardId,
      cleared: defaultDateRange === null,
      custom: defaultDateRange !== null && "from" in timeRange,
    });
    // Clearing changes what later visits open on, not the range on screen.
    if (defaultDateRange === null) setUrlTimeRange(timeRange);
    updateDefaultDateRange.mutate({ projectId, dashboardId, defaultDateRange });
  };

  const saveDashboardChanges = useDebounce(
    (input: {
      projectId: string;
      dashboardId: string;
      definition: { widgets: DashboardPlacement[] };
    }) => {
      updateDashboardDefinition.mutate(input);
    },
    600,
    false,
  );

  // Single write path for definition changes: keeps the ref in sync for
  // readers that commit before the next render, updates state, and schedules
  // the debounced save.
  const applyDashboardDefinition = useCallback(
    (updated: { widgets: DashboardPlacement[] }) => {
      if (!mounted.current || !applyDraft(updated)) return false;
      // Pending layout saves retain their destination after route changes.
      saveDashboardChanges({ projectId, dashboardId, definition: updated });
      return true;
    },
    [applyDraft, saveDashboardChanges, projectId, dashboardId],
  );

  // Helper function to add a widget placement to the dashboard. Defaults to a
  // 6x6 tile below all existing widgets; callers can pass an explicit position
  // (e.g. "paste to the right" of an anchor tile).
  const insertWidgetPlacement = useCallback(
    (
      widgetId: string,
      position?: Partial<{
        x: number;
        y: number;
        x_size: number;
        y_size: number;
      }>,
    ) => {
      // Read through the ref: async callers (paste/duplicate) reach here
      // after a network round-trip.
      const currentDefinition = dashboardDefinitionRef.current;
      if (!mounted.current || !currentDefinition) return false;

      // Find the maximum y position to place the new widget at the bottom
      const maxY =
        currentDefinition.widgets.length > 0
          ? Math.max(...currentDefinition.widgets.map((w) => w.y + w.y_size))
          : 0;

      // Create a new widget placement
      const newWidgetPlacement: DashboardPlacement = {
        id: uuidv4(),
        widgetId,
        type: "widget",
        x: position?.x ?? 0, // Default: start at left
        y: position?.y ?? maxY, // Default: place below existing widgets
        x_size: position?.x_size ?? 6, // Default size (half of 12-column grid)
        y_size: position?.y_size ?? 6, // Default height of 6 rows
      };

      // An explicit position may target an occupied slot ("paste to the
      // right") — push the tiles in the way below it; bottom inserts are
      // collision-free by construction.
      const existingWidgets = position
        ? pushDownForInsertion(currentDefinition.widgets, newWidgetPlacement)
        : currentDefinition.widgets;
      if (
        !applyDashboardDefinition({
          ...currentDefinition,
          widgets: [...existingWidgets, newWidgetPlacement],
        })
      )
        return false;

      // The new widget may land outside the viewport — bring it into view.
      setTimeout(() => {
        document
          .querySelector(`[data-placement-id="${newWidgetPlacement.id}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 150);
      return true;
    },
    [applyDashboardDefinition, dashboardDefinitionRef],
  );

  const addWidgetToDashboard = useCallback(
    (widget: WidgetItem) =>
      insertWidgetPlacement(
        widget.id,
        widget.definition?.kind === "markdown"
          ? { x_size: 12, y_size: 2 }
          : undefined,
      ),
    [insertWidgetPlacement],
  );

  const handleDuplicatePreset = useCallback(
    (
      anchor: PresetPlacement,
      surface: WidgetDuplicateSurface,
      selection: PresetSelection,
    ) => {
      const track = () =>
        capture("dashboard:widget_duplicated", {
          surface,
          isV4,
          kind: "preset",
          preset_id: anchor.presetId,
          dashboard_id: dashboardId,
        });
      copyHomeWidget({
        dateRange: absoluteTimeRange,
        filterState: gridFilterState,
        presetId: anchor.presetId as HomeDashboardPresetId,
        selection,
        place: (widgetId) => {
          const currentAnchor =
            dashboardDefinitionRef.current?.widgets.find(
              (placement) => placement.id === anchor.id,
            ) ?? anchor;
          if (!insertWidgetPlacement(widgetId, placementNextTo(currentAnchor)))
            return false;
          track();
          return true;
        },
      });
    },
    [
      capture,
      dashboardId,
      isV4,
      copyHomeWidget,
      absoluteTimeRange,
      gridFilterState,
      dashboardDefinitionRef,
      insertWidgetPlacement,
    ],
  );

  const handlePastedPreset = useCallback(
    (
      presetId: HomeDashboardPresetId,
      source: "cmd_v" | "dashboard_menu" | "drop",
      anchor?: DashboardPlacement,
      selection: PresetSelection = {},
    ) => {
      const track = () =>
        capture("dashboard:widget_pasted", {
          source,
          kind: "preset",
          preset_id: presetId,
          dashboard_id: dashboardId,
        });
      copyHomeWidget({
        dateRange: absoluteTimeRange,
        filterState: gridFilterState,
        presetId,
        selection,
        place: (widgetId) => {
          const currentAnchor =
            anchor &&
            (dashboardDefinitionRef.current?.widgets.find(
              (placement) => placement.id === anchor.id,
            ) ??
              anchor);
          if (
            !insertWidgetPlacement(
              widgetId,
              currentAnchor ? placementNextTo(currentAnchor) : undefined,
            )
          )
            return false;
          track();
          return true;
        },
      });
    },
    [
      capture,
      dashboardId,
      copyHomeWidget,
      absoluteTimeRange,
      gridFilterState,
      dashboardDefinitionRef,
      insertWidgetPlacement,
    ],
  );

  const { mutateAsync: saveDefinitionAsync } =
    api.dashboardWidgets.saveDefinition.useMutation({
      onSuccess: async () => {
        await utils.dashboardWidgets.invalidate();
      },
    });
  const { mutateAsync: createWidgetAsync } =
    api.dashboardWidgets.create.useMutation();
  const { mutateAsync: deleteWidgetAsync } =
    api.dashboardWidgets.delete.useMutation();

  // Duplicate a tile's widget: create an independent widget row seeded from
  // the source configuration, placed next to the source tile.
  const handleDuplicateWidget = useCallback(
    async (
      anchor: DashboardPlacement,
      widget: WidgetExportSource,
      surface: WidgetDuplicateSurface,
    ) => {
      if (!dashboardDefinitionRef.current) return;
      try {
        const result = widget.definition
          ? await saveDefinitionAsync({
              projectId,
              definition: toEditableWidgetDefinition(
                widgetDefinitionSchema.parse({
                  ...widget.definition,
                  config: {
                    ...widget.definition.config,
                    title:
                      widget.definition.kind === "markdown" &&
                      !widget.definition.config.title
                        ? ""
                        : `${widget.definition.config.title.slice(0, 190)} (Copy)`,
                  },
                }),
              ),
            })
          : await createWidgetAsync({
              projectId,
              ...toWidgetCreateFields(widget),
              name: `${widget.name} (Copy)`,
            });
        const currentAnchor =
          dashboardDefinitionRef.current?.widgets.find(
            (placement) => placement.id === anchor.id,
          ) ?? anchor;
        if (
          !insertWidgetPlacement(
            result.widget.id,
            placementNextTo(currentAnchor),
          )
        ) {
          await deleteWidgetAsync({ projectId, widgetId: result.widget.id });
          return;
        }
        capture("dashboard:widget_duplicated", {
          surface,
          isV4,
          kind: "widget",
          dashboard_id: dashboardId,
          chart_type: widget.chartType,
          view: widget.view,
        });
      } catch (e) {
        showErrorToast(
          "Failed to duplicate widget",
          e instanceof Error ? e.message : "Unknown error",
          classifyTrpcToastError(e, "widget.clone"),
        );
      }
    },
    [
      createWidgetAsync,
      saveDefinitionAsync,
      dashboardDefinitionRef,
      deleteWidgetAsync,
      projectId,
      dashboardId,
      capture,
      insertWidgetPlacement,
      isV4,
    ],
  );

  // Recreate a parsed clipboard widget as a project widget and place it on
  // the dashboard (next to `anchor` when given, else at the bottom).
  const handleParsedWidgetPaste = useCallback(
    async (
      parsed: Exclude<PastedWidgetParseResult, { status: "not-widget" }>,
      source: "cmd_v" | "dashboard_menu" | "drop",
      anchor?: DashboardPlacement,
    ) => {
      if (parsed.status === "invalid") {
        capture("dashboard:widget_paste_rejected", {
          source,
          reason: "invalid",
          dashboard_id: dashboardId,
        });
        showErrorToast(
          "Cannot paste widget",
          parsed.reason,
          {
            operation: "widget.paste",
            errorOrigin: "frontend",
            errorCategory: "user_input",
          },
          "WARNING",
        );
        return;
      }
      // Don't create a widget row the placement step couldn't attach — a
      // paste firing before the dashboard definition has loaded would
      // otherwise leave an orphan widget in the library.
      if (!dashboardDefinitionRef.current) return;
      try {
        const result = parsed.widget.definition
          ? await saveDefinitionAsync({
              projectId,
              definition: toEditableWidgetDefinition(parsed.widget.definition),
            })
          : await createWidgetAsync({
              projectId,
              ...toWidgetCreateFields(parsed.widget),
            });
        const currentAnchor = anchor
          ? (dashboardDefinitionRef.current?.widgets.find(
              (placement) => placement.id === anchor.id,
            ) ?? anchor)
          : undefined;
        const defaultPosition =
          parsed.widget.definition?.kind === "markdown"
            ? { x_size: 12, y_size: 2 }
            : undefined;
        if (
          !insertWidgetPlacement(
            result.widget.id,
            currentAnchor ? placementNextTo(currentAnchor) : defaultPosition,
          )
        ) {
          await deleteWidgetAsync({ projectId, widgetId: result.widget.id });
          return;
        }
        capture("dashboard:widget_pasted", {
          source,
          kind: "widget",
          dashboard_id: dashboardId,
          chart_type: parsed.widget.chartType,
          view: parsed.widget.view,
        });
        if (parsed.removedFilters) {
          showErrorToast(
            "Widget filters were adjusted",
            "Some pasted filters were removed because they are not available in this view.",
            {
              operation: "widget.paste",
              errorOrigin: "frontend",
              errorCategory: "product_state",
            },
            "WARNING",
          );
        }
      } catch (e) {
        showErrorToast(
          "Failed to paste widget",
          e instanceof Error ? e.message : "Unknown error",
          classifyTrpcToastError(e, "widget.paste"),
        );
      }
    },
    [
      capture,
      createWidgetAsync,
      saveDefinitionAsync,
      deleteWidgetAsync,
      dashboardDefinitionRef,
      dashboardId,
      insertWidgetPlacement,
      projectId,
    ],
  );

  // Menu-driven paste ("Paste widget" / "Paste to the right"): read the
  // clipboard and reject non-widget payloads visibly.
  const pasteWidgetFromClipboard = useCallback(
    async (source: "dashboard_menu", anchor?: DashboardPlacement) => {
      const text = await readTextFromClipboard();
      if (text === null) {
        showErrorToast(
          "Clipboard unavailable",
          "Your browser did not allow reading the clipboard. Paste with Cmd/Ctrl+V on the dashboard instead.",
          {
            operation: "widget.paste",
            errorOrigin: "frontend",
            errorCategory: "permission",
          },
          "WARNING",
        );
        return;
      }
      const parsed = parsePastedWidget(text, { isV4 });
      if (parsed.status === "not-widget") {
        const preset = parsePastedPreset(text);
        if (preset.status === "preset") {
          handlePastedPreset(preset.presetId, source, anchor, preset.selection);
          return;
        }
        if (preset.status === "invalid") {
          capture("dashboard:widget_paste_rejected", {
            source,
            reason: "invalid",
            dashboard_id: dashboardId,
          });
          showErrorToast(
            "Cannot paste card",
            preset.reason,
            {
              operation: "dashboard_card.paste",
              errorOrigin: "frontend",
              errorCategory: "user_input",
            },
            "WARNING",
          );
          return;
        }
        capture("dashboard:widget_paste_rejected", {
          source,
          reason: "not_widget",
          dashboard_id: dashboardId,
        });
        showErrorToast(
          "No widget in clipboard",
          "The clipboard does not contain a Langfuse widget JSON. Copy one via a widget's ⋯ menu first.",
          {
            operation: "widget.paste",
            errorOrigin: "frontend",
            errorCategory: "user_input",
          },
          "WARNING",
        );
        return;
      }
      await handleParsedWidgetPaste(parsed, source, anchor);
    },
    [capture, dashboardId, handleParsedWidgetPaste, handlePastedPreset, isV4],
  );

  // Cmd/Ctrl+V on the dashboard pastes a copied widget. Only intercepts when
  // the clipboard actually holds a Langfuse widget payload and the paste is
  // not aimed at a text input.
  useEffect(() => {
    if (!hasCUDAccess) return;

    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      const text = event.clipboardData?.getData("text/plain");
      if (!text) return;
      const parsed = parsePastedWidget(text, { isV4 });
      if (parsed.status === "not-widget") {
        const preset = parsePastedPreset(text);
        // Neither widget nor preset payload: leave the event alone (silent,
        // per spec).
        if (preset.status === "not-preset") return;
        event.preventDefault();
        if (preset.status === "invalid") {
          capture("dashboard:widget_paste_rejected", {
            source: "cmd_v",
            reason: "invalid",
            dashboard_id: dashboardId,
          });
          showErrorToast(
            "Cannot paste card",
            preset.reason,
            {
              operation: "dashboard_card.paste",
              errorOrigin: "frontend",
              errorCategory: "user_input",
            },
            "WARNING",
          );
          return;
        }
        handlePastedPreset(
          preset.presetId,
          "cmd_v",
          undefined,
          preset.selection,
        );
        return;
      }
      event.preventDefault();
      handleParsedWidgetPaste(parsed, "cmd_v");
    };

    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [
    hasCUDAccess,
    isV4,
    handleParsedWidgetPaste,
    handlePastedPreset,
    capture,
    dashboardId,
  ]);

  // Gate the dashboard-menu "Paste widget" item on the clipboard actually
  // holding a pasteable payload, where the browser lets us check silently.
  const [isDashboardMenuOpen, setIsDashboardMenuOpen] = useState(false);
  const [activeDashboardMenuItemId, setActiveDashboardMenuItemId] = useState<
    string | null
  >(null);
  const isPasteablePayload = useCallback(
    (text: string) => isPasteablePlacementPayload(text, { isV4 }),
    [isV4],
  );
  const clipboardProbe = useClipboardWidgetProbe(
    isDashboardMenuOpen && hasCUDAccess,
    isPasteablePayload,
  );

  // Import a dropped dashboard file: recreate its widgets as project widgets
  // and append the placements below the existing content, preserving the
  // file's relative layout.
  const handleDashboardImport = useCallback(
    async (imported: ParsedDashboardImport) => {
      if (!dashboardDefinitionRef.current) return;
      const widgetPlacements = imported.placements.flatMap((p) =>
        p.type === "widget" ? [p] : [],
      );
      try {
        const settled = await Promise.allSettled(
          widgetPlacements.map(async (p) =>
            p.widget.definition
              ? saveDefinitionAsync({
                  projectId,
                  definition: toEditableWidgetDefinition(p.widget.definition),
                })
              : createWidgetAsync({
                  projectId,
                  ...toWidgetCreateFields(p.widget),
                }),
          ),
        );
        const createdWidgets = settled.flatMap((s) =>
          s.status === "fulfilled" ? [s.value] : [],
        );
        if (createdWidgets.length !== widgetPlacements.length) {
          // Partial failure: best-effort delete of the widgets that did get
          // created, so no orphan rows pile up in the widget library.
          await Promise.allSettled(
            createdWidgets.map((created) =>
              deleteWidgetAsync({ projectId, widgetId: created.widget.id }),
            ),
          );
          const firstError = settled.find(
            (s): s is PromiseRejectedResult => s.status === "rejected",
          )?.reason;
          showErrorToast(
            "Failed to import dashboard",
            firstError instanceof Error
              ? firstError.message
              : "Could not create the dashboard's widgets.",
            classifyTrpcToastError(firstError, "dashboard.import"),
          );
          return;
        }

        // Re-read the definition after the awaits: a drag/delete/paste may
        // have landed while the widgets were being created.
        const currentDefinition = dashboardDefinitionRef.current;
        if (!mounted.current || !currentDefinition) {
          await Promise.all(
            createdWidgets.map((created) =>
              deleteWidgetAsync({ projectId, widgetId: created.widget.id }),
            ),
          );
          return;
        }
        const maxY =
          currentDefinition.widgets.length > 0
            ? Math.max(...currentDefinition.widgets.map((w) => w.y + w.y_size))
            : 0;
        const minImportedY = Math.min(...imported.placements.map((p) => p.y));
        const yOffset = maxY - minImportedY;

        let createdIndex = 0;
        const newPlacements: DashboardPlacement[] = imported.placements.map(
          (p) => {
            const base = {
              id: uuidv4(),
              x: p.x,
              y: p.y + yOffset,
              x_size: p.x_size,
              y_size: p.y_size,
            };
            if (p.type === "preset") {
              return { ...base, type: "preset" as const, presetId: p.presetId };
            }
            const widgetId = createdWidgets[createdIndex]!.widget.id;
            createdIndex += 1;
            return { ...base, type: "widget" as const, widgetId };
          },
        );

        if (
          !applyDashboardDefinition({
            ...currentDefinition,
            widgets: [...currentDefinition.widgets, ...newPlacements],
          })
        ) {
          await Promise.all(
            createdWidgets.map((created) =>
              deleteWidgetAsync({ projectId, widgetId: created.widget.id }),
            ),
          );
          return;
        }

        capture("dashboard:dashboard_json_imported", {
          dashboard_id: dashboardId,
          widget_count: widgetPlacements.length,
          preset_count: imported.placements.length - widgetPlacements.length,
          skipped_preset_count: imported.skippedPresetCount,
        });

        setTimeout(() => {
          document
            .querySelector(`[data-placement-id="${newPlacements[0]?.id}"]`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 150);

        showSuccessToast({
          operation: "dashboard.import",
          title: "Dashboard imported",
          description: `Added ${newPlacements.length} widget${
            newPlacements.length === 1 ? "" : "s"
          } from "${imported.name}".`,
        });
        if (imported.removedFilters) {
          showErrorToast(
            "Widget filters were adjusted",
            "Some imported filters were removed because they are not available in this view.",
            {
              operation: "dashboard.import",
              errorOrigin: "frontend",
              errorCategory: "product_state",
            },
            "WARNING",
          );
        }
        if (imported.skippedPresetCount > 0) {
          showErrorToast(
            "Some cards were skipped",
            `${imported.skippedPresetCount} preset card(s) in the file are not available in this Langfuse version.`,
            {
              operation: "dashboard.import",
              errorOrigin: "frontend",
              errorCategory: "product_state",
            },
            "WARNING",
          );
        }
      } catch (e) {
        showErrorToast(
          "Failed to import dashboard",
          e instanceof Error ? e.message : "Unknown error",
          classifyTrpcToastError(e, "dashboard.import"),
        );
      }
    },
    [
      createWidgetAsync,
      saveDefinitionAsync,
      dashboardDefinitionRef,
      deleteWidgetAsync,
      projectId,
      applyDashboardDefinition,
      capture,
      dashboardId,
    ],
  );

  // A dropped file may be a dashboard export or a single widget export.
  const handleDroppedFile = useCallback(
    async (file: File) => {
      const text = await file.text();

      const dashboardResult = parseDashboardImport(text, {
        isV4,
        allowLegacyPresets: false,
      });
      if (dashboardResult.status === "dashboard") {
        await handleDashboardImport(dashboardResult.dashboard);
        return;
      }
      if (dashboardResult.status === "invalid") {
        capture("dashboard:widget_paste_rejected", {
          source: "drop",
          reason: "invalid",
          dashboard_id: dashboardId,
        });
        showErrorToast(
          "Cannot import dashboard",
          dashboardResult.reason,
          {
            operation: "dashboard.import",
            errorOrigin: "frontend",
            errorCategory: "user_input",
          },
          "WARNING",
        );
        return;
      }

      const widgetResult = parsePastedWidget(text, { isV4 });
      if (widgetResult.status === "not-widget") {
        const preset = parsePastedPreset(text);
        if (preset.status === "preset") {
          handlePastedPreset(
            preset.presetId,
            "drop",
            undefined,
            preset.selection,
          );
          return;
        }
        if (preset.status === "invalid") {
          capture("dashboard:widget_paste_rejected", {
            source: "drop",
            reason: "invalid",
            dashboard_id: dashboardId,
          });
          showErrorToast(
            "Cannot import card",
            preset.reason,
            {
              operation: "dashboard_card.import",
              errorOrigin: "frontend",
              errorCategory: "user_input",
            },
            "WARNING",
          );
          return;
        }
        capture("dashboard:widget_paste_rejected", {
          source: "drop",
          reason: "not_widget",
          dashboard_id: dashboardId,
        });
        showErrorToast(
          "Unsupported file",
          "Only Langfuse dashboard or widget JSON files can be dropped here.",
          {
            operation: "dashboard.import",
            errorOrigin: "frontend",
            errorCategory: "user_input",
          },
          "WARNING",
        );
        return;
      }
      await handleParsedWidgetPaste(widgetResult, "drop");
    },
    [
      isV4,
      handleDashboardImport,
      handleParsedWidgetPaste,
      handlePastedPreset,
      capture,
      dashboardId,
    ],
  );

  // Page-wide drop target: dragging a file over the dashboard shows an
  // overlay; dropping imports it.
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    if (!hasCUDAccess) return;

    const isFileDrag = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const onDragEnter = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      dragDepthRef.current += 1;
      setIsDraggingFile(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      // Required for the drop event to fire.
      event.preventDefault();
    };
    const onDragLeave = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingFile(false);
    };
    const onDrop = (event: DragEvent) => {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
      if (!isFileDrag(event)) return;
      event.preventDefault();
      const file = extractTransferFiles(event.dataTransfer)[0];
      if (file) handleDroppedFile(file);
    };

    document.addEventListener("dragenter", onDragEnter);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragenter", onDragEnter);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
    };
  }, [hasCUDAccess, handleDroppedFile]);

  const { nameOptions, tagsOptions } = useDashboardFilterOptions({
    projectId,
    isV4,
    timeRange,
  });

  const filterColumns: React.ComponentProps<typeof FilterInput>["columns"] = [
    {
      name: "Environment",
      id: "environment",
      type: "stringOptions",
      options: environmentOptions,
      internal: "internalValue",
    },
    {
      name: "Trace Name",
      id: "traceName",
      type: "stringOptions",
      options: nameOptions,
      internal: "internalValue",
      nullable: true,
    },
    {
      name: "Observation Name",
      id: "observationName",
      type: "string",
      internal: "internalValue",
      nullable: true,
    },
    {
      name: "Score Name",
      id: "scoreName",
      type: "string",
      internal: "internalValue",
    },
    {
      name: "Trace Tags",
      id: "tags",
      type: "arrayOptions",
      options: tagsOptions,
      internal: "internalValue",
      aliases: ["Tags"],
    },
    {
      name: "User ID",
      id: "user",
      type: "string",
      internal: "internalValue",
      nullable: true,
      aliases: ["User"],
    },
    {
      name: "Session ID",
      id: "session",
      type: "string",
      internal: "internalValue",
      nullable: true,
      aliases: ["Session"],
    },
    {
      name: "Metadata",
      id: "metadata",
      type: "stringObject",
      internal: "internalValue",
    },
    {
      name: "Release",
      id: "release",
      type: "string",
      internal: "internalValue",
      nullable: true,
    },
    {
      name: "Version",
      id: "version",
      type: "string",
      internal: "internalValue",
      nullable: true,
    },
  ];

  // Function to save current filters
  const handleSaveFilters = () => {
    if (!hasCUDAccess) return;

    filtersAtSaveRef.current = currentFilters;
    updateDashboardFilters.mutate({
      projectId,
      dashboardId,
      // Renamed columns are stored by id, which every release can read.
      filters: normalizeFilterColumnNames(
        currentFilters,
        filterColumns.filter((column) => column.aliases),
      ),
    });
  };

  // Fetch widget data if addWidgetId is present
  const widgetToAdd = api.dashboardWidgets.get.useQuery(
    { projectId, widgetId: addWidgetId || "" },
    {
      enabled: Boolean(projectId) && Boolean(addWidgetId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );

  useEffect(() => {
    if (dashboardDefinition && widgetToAdd.data && addWidgetId) {
      if (widgetToAdd.data.invalid) {
        showErrorToast(
          "Cannot add widget",
          "Repair this widget's configuration before adding it to a dashboard.",
          {
            operation: "widget.create",
            errorOrigin: "frontend",
            errorCategory: "user_input",
          },
        );
      } else if (
        !dashboardDefinition.widgets.some(
          (w) => w.type === "widget" && w.widgetId === addWidgetId,
        )
      ) {
        addWidgetToDashboard(widgetToAdd.data);
      }
      // Drop only addWidgetId. Replacing the whole query would also drop the
      // shared filter and date range.
      router.replace(
        withoutQueryParam(router.asPath, "addWidgetId"),
        undefined,
        { shallow: true, scroll: false },
      );
    }
  }, [
    widgetToAdd.data,
    addWidgetId,
    addWidgetToDashboard,
    dashboardDefinition,
    projectId,
    dashboardId,
    router,
  ]);

  // Handle widget selection from dialog
  const handleSelectWidget = (widget: WidgetItem) => {
    addWidgetToDashboard(widget);
  };

  const mutateCloneDashboard = api.dashboard.cloneDashboard.useMutation({
    onSuccess: (data) => {
      setActionError(null);
      utils.dashboard.invalidate();
      capture("dashboard:clone_dashboard", { source: "detail_clone_button" });
      // Redirect to new dashboard
      if (data?.id) {
        router.replace(
          `/project/${projectId}/dashboards/${encodeURIComponent(data.id)}`,
        );
      }
    },
    onError: (e) => {
      reportTrpcErrorWithoutToast(e, "dashboards");
      setActionError(
        formatDashboardActionError(
          e,
          "Couldn't clone dashboard. Please try again.",
        ),
      );
    },
  });

  const handleCloneDashboard = () => {
    if (!projectId || !dashboardId) return;
    setActionError(null);
    mutateCloneDashboard.mutate({ projectId, dashboardId });
  };

  const dashboardTimeRangePresets = DASHBOARD_AGGREGATION_OPTIONS;
  const widgetSchedulerPrefix = `dashboard:${projectId}:${dashboardId}:widget:`;

  const getWidgetSchedulerId = useCallback(
    (widgetPlacementId: string) =>
      `${widgetSchedulerPrefix}${widgetPlacementId}`,
    [widgetSchedulerPrefix],
  );

  // Reset key intentionally excludes the widget set: adding or removing a
  // widget must not re-queue in-flight or already-rendered siblings (which,
  // on the SSE path, blanks them while they re-stream — LFE-10986). A new
  // widget registers with the scheduler incrementally; a removed one
  // unregisters. Only genuinely query-affecting params belong here.
  const schedulerResetKey = useMemo(
    () =>
      getDashboardSchedulerResetKey({
        projectId,
        dashboardId,
        fromIso: absoluteTimeRange?.from?.toISOString() ?? "",
        toIso: absoluteTimeRange?.to?.toISOString() ?? "",
        filters: widgetFilters,
        environments: selectedEnvironments,
      }),
    [
      absoluteTimeRange?.from,
      absoluteTimeRange?.to,
      dashboardId,
      projectId,
      selectedEnvironments,
      widgetFilters,
    ],
  );

  const schedulerStore = useDashboardQueryScheduler({
    maxConcurrent: getDashboardQuerySchedulerMaxConcurrent(timeRange),
    resetKey: schedulerResetKey,
  });

  if (dashboard.isError && isTrpcNotFoundError(dashboard.error)) {
    return (
      <ErrorPage
        title="Dashboard not found"
        message="This dashboard doesn't exist or was deleted."
        additionalButton={{
          label: "Back to dashboards",
          variant: "primary",
          href: `/project/${projectId}/dashboards`,
        }}
      />
    );
  }

  if (dashboard.isError && isTrpcAccessError(dashboard.error)) {
    return (
      <ErrorPage
        title="Access denied"
        message="You don't have access to this dashboard."
        showSwitchAccount
        additionalButton={{
          label: "Back to dashboards",
          variant: "secondary",
          href: `/project/${projectId}/dashboards`,
        }}
      />
    );
  }

  return (
    <ConnectedCloneDashboardDialogController>
      {({ openDialog: openCloneFirstDialog }) => {
        const openCloneFirst = (
          attempt:
            | "layout_change"
            | "delete_widget"
            | "add_widget"
            | "widget_pencil",
          pendingDefinition?: { widgets: DashboardPlacement[] },
        ) => {
          capture("dashboard:locked_edit_attempt", {
            dashboard_id: dashboardId,
            attempt,
            surface: "detail",
          });
          openCloneFirstDialog({
            projectId,
            dashboardId,
            dashboardName: dashboard.data?.name ?? "Dashboard",
            pendingDefinition,
            onCancel: () => {
              setGridResetKey((key) => key + 1);
            },
          });
        };

        const handleDeleteWidget = (tileId: string) => {
          if (!dashboardDefinition) return;

          const updatedDefinition = {
            ...dashboardDefinition,
            widgets: compactAfterRemoval(
              dashboardDefinition.widgets.filter(
                (widget) => widget.id !== tileId,
              ),
            ),
          };

          if (isLockedEditable) {
            openCloneFirst("delete_widget", updatedDefinition);
            return;
          }

          applyDashboardDefinition(updatedDefinition);
        };

        // One add button per page: an empty dashboard shows it in the content area.
        const showEmptyState =
          hasRbacCUDAccess &&
          !dashboard.isPending &&
          !dashboard.isError &&
          dashboardDefinition?.widgets.length === 0;

        const handleAddWidget = () => {
          if (isLockedEditable) {
            openCloneFirst("add_widget");
            return;
          }
          setIsWidgetDialogOpen(true);
        };

        return (
          <DialogController
            closeOnInteractionOutside={false}
            size="default"
            renderContent={({ closeDialog }) =>
              dashboard.data ? (
                <EditDialogDashboardContent
                  closeDialog={closeDialog}
                  projectId={projectId}
                  dashboardId={dashboardId}
                  initialName={dashboard.data.name}
                  initialDescription={dashboard.data.description}
                />
              ) : null
            }
          >
            {({ openDialog: openEditDialog }) => (
              <DashboardQuerySchedulerProvider
                store={schedulerStore}
                keepsToPlanHistory
                shouldBucketQueriesByTimeRange={!("from" in timeRange)}
              >
                <DashboardBlocksProvider
                  key={`${projectId}:${dashboardId}`}
                  projectId={projectId}
                  dashboardId={dashboardId}
                  canEdit={hasCUDAccess}
                  canCloneToEdit={isLockedEditable}
                  readPath={readPath}
                  dateRange={absoluteTimeRange}

                  dashboardDefaultRange={dashboard.data?.defaultDateRange}
                  filterState={gridFilterState}
                  widgets={dashboardDefinition?.widgets ?? []}
                  dashboardState={(() => {
                    if (dashboard.data) return { status: "ready" };
                    if (dashboard.isPending) return { status: "loading" };
                    return {
                      status: "error",
                      retry: () => dashboard.refetch(),
                    };
                  })()}
                >
                  <Page
                    withPadding
                    scrollable
                    headerProps={{
                      title:
                        (dashboard.data?.name || "Dashboard") +
                        (dashboard.data?.owner === "LANGFUSE"
                          ? " (Langfuse Maintained)"
                          : ""),
                      rename:
                        hasCUDAccess && dashboard.data
                          ? {
                              label: "Dashboard name",
                              onRename: renameDashboard,
                            }
                          : undefined,
                      breadcrumb: [
                        {
                          name: "Dashboards",
                          href: `/project/${projectId}/dashboards`,
                        },
                      ],
                      help: {
                        description:
                          dashboard.data?.description ||
                          "No description available",
                      },
                      actionButtonsLeft: (
                        <>
                          <EnvironmentSelect
                            value={selectedEnvironments}
                            onValueChange={setSelectedEnvironmentsDebounced}
                            options={environmentOptionsState.environmentOptions}
                          />
                          <FilterInput
                            columns={filterColumns}
                            value={currentFilters}
                            onChange={handleFiltersChange}
                            onAnalyticsEvent={onFilterAnalyticsEvent}
                          />
                        </>
                      ),
                      actionButtonsRight: (
                        <>
                          {(updateDashboardDefinition.isPending ||
                            updateDashboardMetadata.isPending ||
                            updateDashboardFilters.isPending ||
                            updateDefaultDateRange.isPending ||
                            setHomeDashboard.isPending) && (
                            <span
                              className="flex items-center"
                              title="Saving..."
                              role="status"
                              aria-label="Saving"
                            >
                              <Loader2
                                size="base"
                                color="muted"
                                __rawClassName="animate-spin"
                              />
                            </span>
                          )}
                          {hasCUDAccess && hasUnsavedFilterChanges && (
                            <Button
                              onClick={handleSaveFilters}
                              disabled={updateDashboardFilters.isPending}
                              variant="outline"
                            >
                              {updateDashboardFilters.isPending
                                ? "Saving..."
                                : "Save Filters"}
                            </Button>
                          )}
                          {hasRbacCUDAccess && !showEmptyState && (
                            <DashboardBlocksAddMenu
                              text="Add widget"
                              onExistingWidget={handleAddWidget}
                            />
                          )}
                          {hasCloneAccess && (
                            <Button
                              variant="outline"
                              onClick={handleCloneDashboard}
                              disabled={mutateCloneDashboard.isPending}
                            >
                              <Copy
                                size="base"
                                color="default"
                                __rawClassName="mr-1"
                              />
                              Clone
                            </Button>
                          )}
                          {hasRbacCUDAccess && (
                            <ControlledDropdownMenu
                              open={isDashboardMenuOpen}
                              onOpenChange={setIsDashboardMenuOpen}
                              activeItemId={activeDashboardMenuItemId}
                              onActiveItemChange={setActiveDashboardMenuItemId}
                              placement="bottom-end"
                              items={[
                                ...(hasCUDAccess
                                  ? [
                                      {
                                        type: "item" as const,
                                        id: "paste-widget",
                                        title: "Paste widget",
                                        icon: ClipboardPasteIcon,
                                        disabled:
                                          clipboardProbe === "no-widget"
                                            ? { reason: "" }
                                            : undefined,
                                        onClick: () =>
                                          pasteWidgetFromClipboard(
                                            "dashboard_menu",
                                          ),
                                      },
                                    ]
                                  : []),
                                {
                                  type: "item",
                                  id: "home-dashboard",
                                  title: isCurrentHome
                                    ? "Shown on Home"
                                    : "Use as Home",
                                  icon: HomeIcon,
                                  disabled:
                                    isCurrentHome || setHomeDashboard.isPending
                                      ? { reason: "" }
                                      : undefined,
                                  onClick: () => {
                                    capture(
                                      "dashboard:home_dashboard_set_default",
                                      {
                                        dashboard_id: dashboardId,
                                        source: "detail_menu",
                                      },
                                    );
                                    setHomeDashboard.mutate({
                                      projectId,
                                      dashboardId:
                                        dashboardId ===
                                        LANGFUSE_HOME_DASHBOARD_ID
                                          ? null
                                          : dashboardId,
                                    });
                                  },
                                },
                                ...(hasCUDAccess
                                  ? [
                                      {
                                        type: "item" as const,
                                        id: "edit-dashboard",
                                        title: "Edit name & description",
                                        icon: PencilIcon,
                                        onClick: openEditDialog,
                                      },
                                    ]
                                  : []),
                              ]}
                            >
                              {({ getTriggerProps }) => (
                                <Button
                                  {...getTriggerProps()}
                                  variant="ghost"
                                  size="icon"
                                  aria-label="More actions"
                                >
                                  <MoreVertical size="base" color="default" />
                                </Button>
                              )}
                            </ControlledDropdownMenu>
                          )}
                        </>
                      ),
                    }}
                  >
                    <PageHeaderControlsPortal>
                      {updateDefaultDateRange.error && (
                        <div className="flex max-w-80 items-center gap-1">
                          <InlineErrorState
                            message="Default range not updated"
                            description={formatActionError(
                              updateDefaultDateRange.error,
                              "Try again.",
                            )}
                          />
                          <IconButton
                            icon={X}
                            label="Dismiss"
                            size="sm"
                            onClick={() => updateDefaultDateRange.reset()}
                          />
                        </div>
                      )}
                      {/* The saved default range is known once the dashboard loads. */}
                      {dashboard.isPending ? (
                        <div
                          className="bg-skeleton h-8 w-44 rounded-md"
                          aria-hidden
                        />
                      ) : (
                        <TimeRangePicker
                          presetLockedOn={presetLockedOn}
                          presetsFooter={
                            <>
                              {presetsFooterLock && (
                                <PresetLockFooter {...presetsFooterLock} />
                              )}
                              {dashboard.data &&
                                (hasCUDAccess ||
                                  dashboard.data.defaultDateRange) && (
                                  <DashboardDefaultRangeFooter
                                    timeRange={timeRange}
                                    defaultDateRange={
                                      dashboard.data.defaultDateRange
                                    }
                                    canEdit={hasCUDAccess}
                                    isSaving={updateDefaultDateRange.isPending}
                                    onChange={saveDefaultDateRange}
                                  />
                                )}
                            </>
                          }
                          timeRange={timeRange}
                          onTimeRangeChange={setTimeRange}
                          timeRangePresets={dashboardTimeRangePresets}
                          className="my-0 max-w-full overflow-x-auto"
                          triggerClassName="px-2"
                          disabled={
                            lookbackLimit
                              ? {
                                  before: new Date(
                                    new Date().getTime() -
                                      lookbackLimit * 24 * 60 * 60 * 1000,
                                  ),
                                }
                              : undefined
                          }
                        />
                      )}
                    </PageHeaderControlsPortal>
                    {dataHistoryLock && (
                      <DataHistoryNote {...dataHistoryLock} />
                    )}
                    {addWidgetId && widgetToAdd.isError && !widgetToAdd.data ? (
                      <div className="mb-3">
                        <Banner
                          variant="error"
                          actions={
                            isTrpcNotFoundError(widgetToAdd.error)
                              ? undefined
                              : [
                                  {
                                    text: "Retry",
                                    isLoading: widgetToAdd.isFetching,
                                    onClick: () => {
                                      widgetToAdd.refetch();
                                    },
                                  },
                                ]
                          }
                          onDismiss={() => {
                            router.replace(
                              withoutQueryParam(router.asPath, "addWidgetId"),
                              undefined,
                              { shallow: true, scroll: false },
                            );
                          }}
                        >
                          {isTrpcNotFoundError(widgetToAdd.error)
                            ? "Couldn't add widget because it no longer exists."
                            : "Couldn't load the widget to add to this dashboard."}
                        </Banner>
                      </div>
                    ) : null}
                    {actionError ? (
                      <div className="mb-3">
                        <Banner
                          variant="error"
                          onDismiss={() => setActionError(null)}
                        >
                          {actionError}
                        </Banner>
                      </div>
                    ) : null}
                    {isDraggingFile && (
                      <Layer name="modal">
                        <div className="bg-background/80 pointer-events-none fixed inset-0 flex items-center justify-center backdrop-blur-xs">
                          <div className="border-primary bg-background rounded-lg border-2 border-dashed px-8 py-6 text-center shadow-lg">
                            <p className="font-bold">Drop to import</p>
                            <p className="text-muted-foreground text-sm">
                              Langfuse dashboard or widget JSON
                            </p>
                          </div>
                        </div>
                      </Layer>
                    )}
                    <SelectWidgetDialog
                      open={isWidgetDialogOpen}
                      onOpenChange={setIsWidgetDialogOpen}
                      projectId={projectId}
                      onSelectWidget={handleSelectWidget}
                      dashboardId={dashboardId}
                    />
                    {!dashboard.isError &&
                      (dashboard.isPending || !dashboardDefinition) && (
                        <div className="flex h-3/4 min-h-36 w-full items-center justify-center rounded-md">
                          <div className="bg-skeleton h-full w-full rounded-md" />
                        </div>
                      )}
                    {dashboard.isError && (
                      <div className="flex h-64 items-center justify-center">
                        <InlineErrorState
                          message="Couldn't load this dashboard"
                          onRetry={() => {
                            dashboard.refetch();
                          }}
                          isRetrying={dashboard.isFetching}
                        />
                      </div>
                    )}
                    {showEmptyState && (
                      <div className="flex flex-1 flex-col items-center justify-center gap-3 pb-24">
                        <p className="text-muted-foreground text-sm">
                          No widgets yet
                        </p>
                        <DashboardBlocksAddMenu
                          text="Add your first widget"
                          onExistingWidget={handleAddWidget}
                        />
                      </div>
                    )}
                    {!dashboard.isPending &&
                      dashboardDefinition &&
                      !dashboard.isError &&
                      !showEmptyState && (
                        <div>
                          <DashboardWidgetsGrid
                            key={gridResetKey}
                            dashboardName={dashboard.data?.name}
                            onTimeRangeSelect={setTimeRange}
                            gridProps={{
                              readPath,
                              widgets: dashboardDefinition.widgets,
                              onChange: (updatedWidgets) => {
                                if (isLockedEditable) {
                                  openCloneFirst("layout_change", {
                                    ...dashboardDefinition,
                                    widgets: updatedWidgets,
                                  });
                                  return;
                                }
                                applyDashboardDefinition({
                                  ...dashboardDefinition,
                                  widgets: updatedWidgets,
                                });
                              },
                              canEdit: hasRbacCUDAccess,
                              dashboardId,
                              projectId,
                              dateRange: absoluteTimeRange,
                              filterState: gridFilterState,
                              onDeleteWidget: handleDeleteWidget,
                              dashboardOwner: dashboard.data?.owner,
                              getWidgetSchedulerId,
                              onLockedEditAttempt: isLockedEditable
                                ? () => openCloneFirst("widget_pencil")
                                : undefined,
                              onDuplicateWidget: hasCUDAccess
                                ? handleDuplicateWidget
                                : undefined,
                              onDuplicatePreset: hasCUDAccess
                                ? handleDuplicatePreset
                                : undefined,
                            }}
                          />
                        </div>
                      )}
                  </Page>
                </DashboardBlocksProvider>
              </DashboardQuerySchedulerProvider>
            )}
          </DialogController>
        );
      }}
    </ConnectedCloneDashboardDialogController>
  );
}
