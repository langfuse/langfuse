import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useEffect, useMemo, useRef } from "react";
import { useMediaQuery } from "react-responsive";
import { CopyIcon, CopyPlusIcon, PencilIcon, TrashIcon } from "@langfuse/icons";
import { type FilterState, type HomeDashboardPresetId } from "@langfuse/shared";
import { type ViewVersion } from "@langfuse/shared/query";
import type { ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { findClosestDashboardInterval } from "@/src/utils/date-range-utils";
import {
  getHomePreset,
  getHomePresetMetadata,
  type PresetSelection,
  type PresetSelectionActions,
  type PresetWidgetContext,
} from "@/src/features/dashboard/components/home-preset-registry";
import { useDashboardAgentScope } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { buildPresetExport } from "@/src/features/dashboard/utils/dashboard-import-export";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { UNAVAILABLE_WIDGET_TITLE } from "./InvalidWidgetCard";
import {
  DataCard,
  type DataCardActions,
} from "@/src/components/design-system/DataCard/DataCard";

/**
 * A "preset" dashboard placement: renders a registered curated component by
 * presetId (with its own chrome and data fetches) instead of a
 * DashboardWidget row + executeQuery. See the preset registry.
 */
export interface PresetPlacement {
  id: string;
  presetId: string;
  x: number;
  y: number;
  x_size: number;
  y_size: number;
  type: "preset";
}

export function PresetDashboardWidget({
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
  onDuplicatePreset,
  onEditPreset,
  heightBehavior,
}: {
  projectId: string;
  dashboardId: string;
  chartSync: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
  /** Resolved by the page controller — the card must not guess the version. */
  readPath: ResolvedReadPath;
  placement: PresetPlacement;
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
   * Adds another placement of this preset card next to this tile (clone).
   * Passed only on editable (non-locked) dashboards.
   */
  showDuplicateButton?: boolean;
  onDuplicatePreset?: (
    anchor: PresetPlacement,
    selection: PresetSelection,
  ) => void;
  onEditPreset?: (
    placement: PresetPlacement,
    selection: PresetSelection,
  ) => void;
  heightBehavior:
    | { mode: "fixed" }
    | {
        mode: "content";
        onHeightChange: (placementId: string, height: number) => void;
      };
}) {
  const agentScope = useDashboardAgentScope();
  const metricsVersion: ViewVersion = readPath === "v4" ? "v2" : "v1";
  const supportsAgentScope =
    metricsVersion === "v2" && placement.presetId === "home-model-usage";
  const touchActions = useMediaQuery({
    query: "(pointer: coarse), (hover: none)",
  });

  const hasRbacCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });
  const hasCUDAccess = hasRbacCUDAccess && dashboardOwner !== "LANGFUSE";
  const isLockedEditable =
    hasRbacCUDAccess &&
    dashboardOwner === "LANGFUSE" &&
    Boolean(onLockedEditAttempt);

  const renderPreset = getHomePreset(placement.presetId);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const onHeightChange =
    heightBehavior.mode === "content"
      ? heightBehavior.onHeightChange
      : undefined;

  useEffect(() => {
    if (!onHeightChange) return;

    const element = contentRef.current ?? wrapperRef.current;
    if (!element) return;

    const reportHeight = () => {
      const parent = contentRef.current ? element.parentElement : null;
      const chromeHeight = parent
        ? Math.max(0, parent.offsetHeight - parent.clientHeight)
        : 0;
      onHeightChange(
        placement.id,
        Math.max(element.offsetHeight, element.scrollHeight) + chromeHeight,
      );
    };
    const resizeObserver = new ResizeObserver(reportHeight);
    const mutationObserver = new MutationObserver(reportHeight);
    resizeObserver.observe(element);
    mutationObserver.observe(element, { childList: true, subtree: true });
    reportHeight();

    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [onHeightChange, placement.id]);

  const ctx: PresetWidgetContext = useMemo(() => {
    const fromTimestamp = dateRange
      ? dateRange.from
      : new Date(new Date().getTime() - 1000);
    const toTimestamp = dateRange ? dateRange.to : new Date();
    const timeFilter: FilterState = [
      {
        type: "datetime",
        column: "startTime",
        operator: ">",
        value: fromTimestamp,
      },
      {
        type: "datetime",
        column: "startTime",
        operator: "<",
        value: toTimestamp,
      },
    ];
    const globalFilterState: FilterState =
      agentScope && supportsAgentScope
        ? [
            ...filterState,
            {
              type: "string",
              column: "agentName",
              operator: "=",
              value: agentScope.name,
            },
          ]
        : filterState;

    return {
      projectId,
      globalFilterState,
      mergedFilterState: [...globalFilterState, ...timeFilter],
      fromTimestamp,
      toTimestamp,
      agg:
        findClosestDashboardInterval({
          from: fromTimestamp,
          to: toTimestamp,
        }) ?? "last7Days",
      isLoading: false,
      metricsVersion,
      schedulerId,
      syncId: dashboardId,
      sync: chartSync,
      // Fill the grid cell in both fixed and content-sized modes; content-sized
      // presets measure their intrinsic inner content via contentRef.
      className: "h-full",
    };
  }, [
    dashboardId,
    chartSync,
    dateRange,
    filterState,
    metricsVersion,
    projectId,
    schedulerId,
    agentScope,
    supportsAgentScope,
  ]);

  const handleDelete = () => {
    if (isLockedEditable) {
      // The clone-first dialog is the confirmation on locked dashboards.
      onDeleteWidget(placement.id);
      return;
    }
    if (confirm("Please confirm deletion")) {
      onDeleteWidget(placement.id);
    }
  };

  const capture = usePostHogClientCapture();
  const handleCopyToClipboard = async (selection: PresetSelection) => {
    try {
      await copyTextToClipboard(
        JSON.stringify(
          buildPresetExport(placement.presetId, selection),
          null,
          2,
        ),
      );
      capture("dashboard:widget_copied_to_clipboard", {
        surface: "grid_menu",
        kind: "preset",
        preset_id: placement.presetId,
        dashboard_id: dashboardId,
      });
      showSuccessToast({
        operation: "dashboard_card.copy",
        title: "Card copied",
        description: "Paste it on any dashboard with Cmd/Ctrl+V.",
      });
    } catch {
      showErrorToast("Copy failed", "Could not write to the clipboard.", {
        operation: "dashboard_card.copy",
        errorOrigin: "frontend",
        errorCategory: "permission",
      });
    }
  };

  if (!renderPreset) {
    return (
      <DataCard
        title="Unknown preset"
        content={{
          type: "error",
          title: UNAVAILABLE_WIDGET_TITLE,
          message: `Unknown preset: ${placement.presetId}`,
        }}
      />
    );
  }

  if (agentScope && !supportsAgentScope) {
    return (
      <DataCard
        title={
          getHomePresetMetadata(
            placement.presetId as HomeDashboardPresetId,
            metricsVersion,
          ).name
        }
        content={{
          type: "empty",
          message: "Clear the Agent filter to view this widget.",
        }}
      />
    );
  }

  const actionsForSelection: PresetSelectionActions = (selection) => {
    const duplicate =
      !readOnly && hasCUDAccess && onDuplicatePreset
        ? () => onDuplicatePreset(placement, selection)
        : undefined;
    const actions: DataCardActions = {
      buttons:
        showDuplicateButton && duplicate
          ? [
              {
                id: "duplicate",
                label: "Duplicate widget",
                icon: CopyPlusIcon,
                onClick: duplicate,
              },
            ]
          : [],
      draggable: !readOnly && (hasCUDAccess || isLockedEditable),
      menu: [
        {
          type: "item",
          id: "copy",
          title: "Copy card",
          icon: CopyIcon,
          onClick: () => handleCopyToClipboard(selection),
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
        ...(!readOnly && (hasCUDAccess || isLockedEditable)
          ? [
              { id: "delete-separator", type: "separator" as const },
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
    };
    return {
      ...actions,
      inline: touchActions,
      noCapture: touchActions,
      buttons: [
        ...(!readOnly && hasRbacCUDAccess && onEditPreset
          ? [
              {
                id: "edit",
                label: "Edit widget",
                icon: PencilIcon,
                onClick: () => onEditPreset(placement, selection),
              },
            ]
          : []),
        ...(actions.buttons ?? []),
      ],
    };
  };

  return (
    <div className="group relative h-full w-full">
      <div
        ref={wrapperRef}
        className={
          heightBehavior.mode === "content"
            ? "h-full w-full"
            : "h-full w-full overflow-y-auto"
        }
      >
        {renderPreset({
          ...ctx,
          contentRef:
            heightBehavior.mode === "content" ? contentRef : undefined,
          actions: actionsForSelection({}),
          actionsForSelection,
        })}
      </div>
    </div>
  );
}
