import { DashboardChartSyncProvider } from "@/src/features/dashboard/hooks/DashboardChartSyncProvider";
import { useRouter } from "next/router";
import { ConnectedCloneDashboardDialogController } from "@/src/features/dashboard/components/ConnectedCloneDashboardDialogController";
import { openPresetInDashboardCopy } from "./homePresetNavigation";
import { type ComponentProps } from "react";
import { api } from "@/src/utils/api";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { HOME_DASHBOARD_PRESET_IDS } from "@langfuse/shared";
import { DashboardGrid } from "@/src/features/widgets/components/DashboardGrid";
import {
  useDashboardBlocks,
  type HomePresetDraft,
  type BlockEditorRequest,
  DashboardBlocksContext,
} from "./dashboard-block-context";
type GridProps = ComponentProps<typeof DashboardGrid>;

export function DashboardWidgetsGrid({
  gridProps,
  dashboardName,
  onTimeRangeSelect,
}: {
  gridProps: GridProps;
  dashboardName?: string;
  onTimeRangeSelect: (range: { from: Date; to: Date }) => void;
}) {
  return (
    <DashboardChartSyncProvider>
      {gridProps.dashboardOwner === "LANGFUSE" && dashboardName ? (
        <ManagedDashboardCanvas
          gridProps={gridProps}
          dashboardName={dashboardName}
          onTimeRangeSelect={onTimeRangeSelect}
        />
      ) : (
        <DashboardWidgetsGridContent
          gridProps={gridProps}
          onTimeRangeSelect={onTimeRangeSelect}
        />
      )}
    </DashboardChartSyncProvider>
  );
}

function ManagedDashboardCanvas({
  gridProps,
  dashboardName,
  onTimeRangeSelect,
}: {
  gridProps: GridProps;
  dashboardName: string;
  onTimeRangeSelect: (range: { from: Date; to: Date }) => void;
}) {
  const router = useRouter();
  const context = useDashboardBlocks();
  const utils = api.useUtils();
  const { projectId, dashboardId, track } = context;
  const openWidgetInCopy = async (
    copyId: string,
    request: BlockEditorRequest,
  ) => {
    try {
      const copy = await utils.dashboard.getDashboard.fetch({
        projectId,
        dashboardId: copyId,
      });
      const placement = copy.definition.widgets.find(
        (item) => item.id === request.placementId,
      );
      let widgetRequest = request;
      if (
        placement?.type === "widget" &&
        placement.widgetId !== request.managedSource?.widgetId
      ) {
        const widget = await utils.dashboardWidgets.get.fetch({
          projectId,
          widgetId: placement.widgetId,
        });
        if (!widget.invalid && widget.definition && widget.owner === "PROJECT")
          widgetRequest = {
            kind: widget.definition.kind,
            definition: widget.definition,
            widgetId: widget.id,
            expectedRevision: widget.revision,
            placementId: placement.id,
          };
      }
      await openPresetInDashboardCopy(router, {
        projectId,
        dashboardId: copyId,
        widget: widgetRequest,
        preview: {
          dateRange: gridProps.dateRange,
          filterState: gridProps.filterState,
          readPath: gridProps.readPath,
        },
      });
    } catch (error) {
      showErrorToast(
        "Could not open widget",
        "Your dashboard copy is saved. Open it to continue editing.",
        classifyTrpcToastError(error, "dashboardWidgets.get"),
      );
    }
  };
  return (
    <ConnectedCloneDashboardDialogController>
      {({ openDialog }) => (
        <DashboardBlocksContext.Provider
          value={{
            ...context,
            openEditor: (request) => {
              if (!context.capabilities[request.kind] || !request.managedSource)
                return;
              track("edit", request.kind, false);
              openDialog({
                projectId,
                dashboardId,
                dashboardName,
                onOpenCopy: (copyId) => openWidgetInCopy(copyId, request),
              });
            },
          }}
        >
          <DashboardWidgetsGridContent
            gridProps={gridProps}
            onTimeRangeSelect={onTimeRangeSelect}
            onClonePreset={(preset) => {
              track("preset_edit", "multiQuery", false, preset.source.presetId);
              openDialog({
                projectId,
                dashboardId,
                dashboardName,
                onOpenCopy: (copyId) =>
                  openPresetInDashboardCopy(router, {
                    projectId,
                    dashboardId: copyId,
                    preset,
                    preview: {
                      dateRange: gridProps.dateRange,
                      filterState: gridProps.filterState,
                      readPath: gridProps.readPath,
                    },
                  }),
              });
            }}
          />
        </DashboardBlocksContext.Provider>
      )}
    </ConnectedCloneDashboardDialogController>
  );
}

function DashboardWidgetsGridContent({
  gridProps,
  onClonePreset,
  onTimeRangeSelect,
}: {
  gridProps: GridProps;
  onClonePreset?: (preset: HomePresetDraft) => void;
  onTimeRangeSelect: (range: { from: Date; to: Date }) => void;
}) {
  const { canEdit, capabilities, openEditor } = useDashboardBlocks();
  const beginPresetEdit: NonNullable<GridProps["onEditPreset"]> = (
    placement,
    selection,
  ) => {
    const presetId = HOME_DASHBOARD_PRESET_IDS.find(
      (id) => id === placement.presetId,
    );
    if (!presetId) return;
    const preset = {
      source: { placementId: placement.id, presetId },
      selection,
    };
    if (canEdit) openEditor({ kind: "multiQuery", preset });
    else onClonePreset?.(preset);
  };
  return (
    <DashboardGrid
      {...gridProps}
      onTimeRangeSelect={onTimeRangeSelect}
      onEditPreset={
        capabilities.multiQuery && (canEdit || onClonePreset)
          ? beginPresetEdit
          : undefined
      }
      duplicateSurface={
        canEdit && capabilities.multiQuery ? "grid_toolbar" : "grid_menu"
      }
    />
  );
}
