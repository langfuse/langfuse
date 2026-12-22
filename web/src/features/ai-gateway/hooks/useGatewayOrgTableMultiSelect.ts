import { useMemo } from "react";
import { useStore } from "zustand";

import type { MultiSelect } from "@/src/components/table/data-table-toolbar";
import type { TableSelectionStore } from "@/src/components/table/table-selection-store";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";

/**
 * Shared checkbox selection column + cross-page "Select all" banner wiring for
 * org-scoped gateway tables. Subscribes only to derived booleans so toggling
 * individual rows does not re-render the table.
 */
export function useGatewayOrgTableMultiSelect<TRow extends { id: string }>({
  tableName,
  rows,
  totalCount,
  pagination,
  selectionStore,
  selectColumnSize,
}: {
  tableName: string;
  rows: readonly TRow[] | undefined;
  totalCount: number | null;
  pagination: { pageIndex: number; pageSize: number };
  selectionStore: TableSelectionStore;
  selectColumnSize?: number;
}) {
  const { selectActionColumn } = TableSelectionManager<TRow>({
    projectId: "",
    tableName,
    setSelectedRows: selectionStore.getState().actions.setRowSelection,
    setSelectAll: selectionStore.getState().actions.setSelectAll,
    selectionStore,
  });

  const canShowSelectAllBanner =
    pagination.pageIndex === 0 &&
    totalCount !== null &&
    totalCount > pagination.pageSize &&
    (rows?.length ?? 0) > 0;
  const showSelectAllBanner = useStore(selectionStore, (s) => {
    if (!canShowSelectAllBanner || !rows) return false;
    return rows.every((row) => Boolean(s.rowSelection[row.id]));
  });
  const selectAll = useStore(selectionStore, (s) =>
    canShowSelectAllBanner ? s.selectAll : false,
  );
  const bannerRowIds = useMemo(
    () => (showSelectAllBanner && rows ? rows.map((row) => row.id) : []),
    [showSelectAllBanner, rows],
  );

  const multiSelect: MultiSelect = {
    selectAll,
    setSelectAll: selectionStore.getState().actions.setSelectAll,
    selectedRowIds: bannerRowIds,
    setRowSelection: selectionStore.getState().actions.setRowSelection,
    pageSize: pagination.pageSize,
    pageIndex: pagination.pageIndex,
    totalCount,
  };

  return {
    selectColumn: {
      ...selectActionColumn,
      cellClassName: selectActionColumn.cellClassName
        ? `${selectActionColumn.cellClassName} cursor-default`
        : "cursor-default",
      ...(selectColumnSize !== undefined
        ? {
            size: selectColumnSize,
            minSize: selectColumnSize,
            maxSize: selectColumnSize,
          }
        : {}),
      enableResizing: false,
    },
    multiSelect,
  };
}
