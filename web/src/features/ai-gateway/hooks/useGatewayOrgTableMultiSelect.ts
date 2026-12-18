import type { TableSelectionStore } from "@/src/components/table/table-selection-store";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";

/**
 * Shared checkbox column for org-scoped gateway tables. Subscribes inside the
 * selection manager so toggling rows does not re-render the table.
 */
export function useGatewayOrgTableMultiSelect<TRow extends { id: string }>({
  tableName,
  selectionStore,
  selectColumnSize,
}: {
  tableName: string;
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
  };
}
