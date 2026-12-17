/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type FilterState,
  type TableViewPresetState,
  TableViewPresetTableName,
} from "@langfuse/shared";
import {
  type ColumnOrderState,
  type VisibilityState,
} from "@tanstack/react-table";
import isEqual from "lodash/isEqual";
import { type FilterBuilderColumn } from "@/src/components/design-system/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";

import {
  ModernSessionFilterDialogContent,
  type ModernSessionFilterDialogViewActions,
} from "@/src/features/sessions/ModernSessionFilterDialogContent";
import { ModernSessionSaveViewDialogContent } from "@/src/features/sessions/ModernSessionSaveViewDialogContent";
import { SESSION_DETAIL_SYSTEM_PRESETS } from "@/src/features/sessions/session-detail-presets";
import { type ModernSessionSidebarFilterControls } from "@/src/features/sessions/ModernSessionSidebar";
import {
  TableViewPresetsDrawerContent,
  TableViewPresetsDrawerRoot,
} from "@/src/components/table/table-view-presets/components/data-table-view-presets-drawer";
import type { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import { useViewData } from "@/src/components/table/table-view-presets/hooks/useViewData";
import { useViewMutations } from "@/src/components/table/table-view-presets/hooks/useViewMutations";
import { Dialog } from "@/src/components/ui/dialog";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

type ViewControllers = Pick<
  ReturnType<typeof useTableViewManager>,
  | "selectedViewId"
  | "appliedViewId"
  | "viewUpdateTarget"
  | "filterEditorResetKey"
  | "handleSetViewId"
  | "handleUserStateChange"
  | "applyViewState"
>;

type ModernSessionFilterControlsProps = {
  projectId: string;
  filterState: FilterState;
  filterColumns: FilterBuilderColumn[];
  onChange: (filters: FilterState) => void;
  viewControllers: ViewControllers;
  currentViewState: {
    orderBy: null;
    filters: FilterState;
    columnOrder: ColumnOrderState;
    columnVisibility: VisibilityState;
    searchQuery: string;
  };
  children: (controls: ModernSessionSidebarFilterControls) => ReactNode;
};

const normalizeFilters = (filters: FilterState) =>
  filters.map((filter) =>
    Object.fromEntries(
      Object.entries(filter).filter(([, value]) => value !== undefined),
    ),
  );

export function ModernSessionFilterControls({
  projectId,
  filterState,
  filterColumns,
  onChange,
  viewControllers,
  currentViewState,
  children,
}: ModernSessionFilterControlsProps) {
  const capture = usePostHogClientCapture();
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const [saveViewDialogOpen, setSaveViewDialogOpen] = useState(false);
  const [manageViewsOpen, setManageViewsOpen] = useState(false);
  const [filtersToSave, setFiltersToSave] = useState<FilterState>([]);
  const [saveViewError, setSaveViewError] = useState<string | null>(null);
  const [updateViewError, setUpdateViewError] = useState<string | null>(null);
  const filterDialogOpenRef = useRef(false);
  const filterDialogSessionRef = useRef(0);
  const pendingUpdateSessionRef = useRef(0);
  const saveViewDialogOpenRef = useRef(false);
  const saveViewDialogSessionRef = useRef(0);
  const pendingCreateSessionRef = useRef(0);

  useEffect(() => {
    filterDialogOpenRef.current = filterDialogOpen;
    return () => {
      filterDialogOpenRef.current = false;
    };
  }, [filterDialogOpen]);

  useEffect(() => {
    saveViewDialogOpenRef.current = saveViewDialogOpen;
    return () => {
      saveViewDialogOpenRef.current = false;
    };
  }, [saveViewDialogOpen]);

  const activeFilterCount = filterState.length;
  const { TableViewPresetsList } = useViewData({
    tableName: TableViewPresetTableName.SessionDetail,
    projectId,
  });
  const hasWriteAccess = useHasProjectAccess({
    projectId,
    scope: "TableViewPresets:CUD",
  });
  const isCurrentCreateSession = () =>
    saveViewDialogOpenRef.current &&
    pendingCreateSessionRef.current === saveViewDialogSessionRef.current;

  const { createMutation, updateConfigMutation } = useViewMutations({
    handleSetViewId: (viewId) => {
      if (!isCurrentCreateSession()) return;
      viewControllers.handleSetViewId(viewId);
    },
    applyViewState: (view) => {
      if (!isCurrentCreateSession()) return;
      viewControllers.applyViewState(view);
    },
    onError: (error, action) => {
      if (action === "create") {
        const isInlineVisible =
          saveViewDialogOpenRef.current &&
          pendingCreateSessionRef.current === saveViewDialogSessionRef.current;
        if (!isInlineVisible) return false;
        setSaveViewError(
          formatActionError(error, "Couldn't save view. Try again."),
        );
        return true;
      }
      if (action === "update") {
        const isInlineVisible =
          filterDialogOpenRef.current &&
          pendingUpdateSessionRef.current === filterDialogSessionRef.current;
        if (!isInlineVisible) return false;
        setUpdateViewError(
          formatActionError(error, "Couldn't update view. Try again."),
        );
        return true;
      }
      return false;
    },
  });

  const matchingSystemPreset = SESSION_DETAIL_SYSTEM_PRESETS.find(
    (preset) => preset.id === viewControllers.selectedViewId,
  );
  const matchingSavedView = TableViewPresetsList?.find(
    (view) => view.id === viewControllers.selectedViewId,
  );
  const updateViewId =
    viewControllers.selectedViewId ?? viewControllers.viewUpdateTarget?.viewId;
  const updateView = TableViewPresetsList?.find(
    (view) => view.id === updateViewId && !view.isSystem,
  );
  const activeViewName = matchingSystemPreset?.name ?? matchingSavedView?.name;

  const openFilterDialog = () => {
    setUpdateViewError(null);
    filterDialogOpenRef.current = true;
    setFilterDialogOpen(true);
    capture("table:filter_builder_open", {
      tableName: "session-detail",
      isV4: true,
    });
  };

  const applyFilters = (nextFilters: FilterState) => {
    if (isEqual(normalizeFilters(nextFilters), normalizeFilters(filterState))) {
      setFilterDialogOpen(false);
      return;
    }

    onChange(nextFilters);
    const appliedFilter = nextFilters[nextFilters.length - 1];
    if (appliedFilter) {
      capture("filters:applied", {
        surface: "filter_builder",
        tableName: "session-detail",
        column: appliedFilter.column,
        filterType: appliedFilter.type,
        operator: appliedFilter.operator,
        ...("key" in appliedFilter && appliedFilter.key
          ? { key: appliedFilter.key }
          : {}),
        valueCount: Array.isArray(appliedFilter.value)
          ? appliedFilter.value.length
          : 1,
        conditionCount: nextFilters.length,
        columnConditionCount: nextFilters.filter(
          (filter) => filter.column === appliedFilter.column,
        ).length,
        isV4: true,
      });
    } else if (filterState.length > 0) {
      capture("filters:cleared", {
        surface: "filter_builder",
        tableName: "session-detail",
        clearedCount: filterState.length,
        isV4: true,
      });
    }
    setFilterDialogOpen(false);
  };

  const saveView = (name: string) => {
    if (createMutation.isPending) return;
    setSaveViewError(null);
    const requestSession = saveViewDialogSessionRef.current;
    pendingCreateSessionRef.current = requestSession;
    capture("saved_views:create", {
      tableName: TableViewPresetTableName.SessionDetail,
    });
    createMutation.mutate(
      {
        name,
        tableName: TableViewPresetTableName.SessionDetail,
        projectId,
        orderBy: null,
        filters: filtersToSave,
        columnOrder: currentViewState.columnOrder,
        columnVisibility: currentViewState.columnVisibility,
        searchQuery: "",
      },
      {
        onSuccess: () => {
          if (
            !saveViewDialogOpenRef.current ||
            saveViewDialogSessionRef.current !== requestSession
          ) {
            return;
          }
          setSaveViewError(null);
          saveViewDialogOpenRef.current = false;
          saveViewDialogSessionRef.current += 1;
          setSaveViewDialogOpen(false);
        },
      },
    );
  };

  const updateCurrentView = (filters: FilterState) => {
    if (!updateView || updateConfigMutation.isPending) return;

    setUpdateViewError(null);
    const requestSession = filterDialogSessionRef.current;
    pendingUpdateSessionRef.current = requestSession;
    capture("saved_views:update_config", {
      tableName: TableViewPresetTableName.SessionDetail,
      viewId: updateView.id,
    });

    const viewWasApplied =
      viewControllers.appliedViewId === updateView.id ||
      (viewControllers.viewUpdateTarget?.viewId === updateView.id &&
        viewControllers.viewUpdateTarget.columnsApplied);
    updateConfigMutation.mutate(
      {
        projectId,
        name: updateView.name,
        id: updateView.id,
        tableName: TableViewPresetTableName.SessionDetail,
        orderBy: null,
        filters,
        columnOrder: viewWasApplied
          ? currentViewState.columnOrder
          : updateView.columnOrder,
        columnVisibility: viewWasApplied
          ? currentViewState.columnVisibility
          : updateView.columnVisibility,
        searchQuery: "",
      },
      {
        onSuccess: () => {
          if (
            !filterDialogOpenRef.current ||
            filterDialogSessionRef.current !== requestSession
          ) {
            return;
          }
          setUpdateViewError(null);
          onChange(filters);
          filterDialogOpenRef.current = false;
          filterDialogSessionRef.current += 1;
          setFilterDialogOpen(false);
        },
      },
    );
  };

  const openSaveViewDialog = (filters: FilterState) => {
    setSaveViewError(null);
    setUpdateViewError(null);
    setFiltersToSave(filters);
    filterDialogOpenRef.current = false;
    filterDialogSessionRef.current += 1;
    setFilterDialogOpen(false);
    saveViewDialogOpenRef.current = true;
    setSaveViewDialogOpen(true);
  };

  const applyPreset = (
    preset: (typeof SESSION_DETAIL_SYSTEM_PRESETS)[number],
  ) => {
    capture("saved_views:system_preset_selected", {
      tableName: TableViewPresetTableName.SessionDetail,
      presetId: preset.id,
    });
    viewControllers.handleSetViewId(preset.id);
    viewControllers.applyViewState(
      {
        filters: preset.filters,
        columnOrder: [],
        columnVisibility: {},
        orderBy: null,
        searchQuery: "",
      },
      { trigger: "system_preset", viewId: preset.id },
    );
  };

  const applySavedView = (
    view: TableViewPresetState & { id: string; name: string },
  ) => {
    capture("saved_views:view_selected", {
      tableName: TableViewPresetTableName.SessionDetail,
      viewId: view.id,
    });
    viewControllers.handleSetViewId(view.id);
    viewControllers.applyViewState(view, {
      trigger: "select",
      viewId: view.id,
    });
  };

  const clearFilters = () => {
    viewControllers.handleUserStateChange(filterState, [], { force: true });
    onChange([]);
    capture("filters:cleared", {
      surface: "filter_builder",
      tableName: "session-detail",
      clearedCount: activeFilterCount,
      isV4: true,
    });
  };

  const writableViewActions: ModernSessionFilterDialogViewActions = updateView
    ? {
        type: "update",
        viewName: updateView.name,
        isUpdating: updateConfigMutation.isPending,
        onCreate: openSaveViewDialog,
        onUpdate: updateCurrentView,
      }
    : {
        type: "create",
        onCreate: openSaveViewDialog,
      };
  const filterDialogViewActions: ModernSessionFilterDialogViewActions =
    hasWriteAccess ? writableViewActions : { type: "none" };

  return (
    <>
      {children({
        activeFilterCount,
        activeFilters: filterState,
        activeViewName,
        selectedViewId: viewControllers.selectedViewId,
        matchingSystemPresetId: matchingSystemPreset?.id,
        matchingSavedViewId: matchingSavedView?.id,
        savedViews:
          TableViewPresetsList?.filter((view) => !view.isSystem) ?? [],
        onApplyPreset: applyPreset,
        onApplySavedView: applySavedView,
        onManageViews: () =>
          window.requestAnimationFrame(() => setManageViewsOpen(true)),
        onOpenFilterDialog: () =>
          window.requestAnimationFrame(openFilterDialog),
        onClearFilters: clearFilters,
      })}

      <Dialog
        open={filterDialogOpen}
        onOpenChange={(open) => {
          filterDialogOpenRef.current = open;
          if (!open) {
            filterDialogSessionRef.current += 1;
            setUpdateViewError(null);
          }
          setFilterDialogOpen(open);
        }}
      >
        {filterDialogOpen ? (
          <ModernSessionFilterDialogContent
            key={viewControllers.filterEditorResetKey}
            initialFilters={filterState}
            filterColumns={filterColumns}
            viewActions={filterDialogViewActions}
            error={updateViewError ?? undefined}
            onCancel={() => {
              filterDialogOpenRef.current = false;
              filterDialogSessionRef.current += 1;
              setUpdateViewError(null);
              setFilterDialogOpen(false);
            }}
            onApplyFilters={applyFilters}
          />
        ) : null}
      </Dialog>

      <Dialog
        open={saveViewDialogOpen}
        onOpenChange={(open) => {
          saveViewDialogOpenRef.current = open;
          if (!open) {
            saveViewDialogSessionRef.current += 1;
            setSaveViewError(null);
          }
          setSaveViewDialogOpen(open);
          if (!open) {
            filterDialogOpenRef.current = true;
            setFilterDialogOpen(true);
          }
        }}
      >
        {saveViewDialogOpen ? (
          <ModernSessionSaveViewDialogContent
            allowedOwnerships={["PROJECT"]}
            showOwnership={false}
            isSaving={createMutation.isPending}
            error={saveViewError ?? undefined}
            onSave={saveView}
          />
        ) : null}
      </Dialog>

      <TableViewPresetsDrawerRoot
        tableName={TableViewPresetTableName.SessionDetail}
        open={manageViewsOpen}
        onOpenChange={setManageViewsOpen}
      >
        <TableViewPresetsDrawerContent
          viewConfig={{
            tableName: TableViewPresetTableName.SessionDetail,
            projectId,
            controllers: viewControllers,
          }}
          currentState={currentViewState}
          systemFilterPresets={SESSION_DETAIL_SYSTEM_PRESETS}
        />
      </TableViewPresetsDrawerRoot>
    </>
  );
}
