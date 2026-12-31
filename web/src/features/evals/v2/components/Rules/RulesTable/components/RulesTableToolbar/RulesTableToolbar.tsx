import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { RuleTableRow } from "@/src/features/evals/v2/types/rules";
import type { ColumnOrderState, VisibilityState } from "@tanstack/react-table";
import { type Dispatch, type SetStateAction, type ComponentProps } from "react";
import type {
  CustomRowHeightControl,
  RowHeight,
} from "@/src/components/table/data-table-row-height-switch";
import type { FilterState, OrderByState } from "@langfuse/shared";

export function RulesTableToolbar({
  columns,
  currentQuery,
  columnVisibility,
  setColumnVisibility,
  columnOrder,
  setColumnOrder,
  rowHeight,
  setRowHeight,
  customRowHeight,
  filterState,
  orderByState,
  viewConfig,
}: {
  columns: LangfuseColumnDef<RuleTableRow>[];
  currentQuery: string | undefined;
  columnVisibility: VisibilityState;
  setColumnVisibility: Dispatch<SetStateAction<VisibilityState>>;
  columnOrder: ColumnOrderState;
  setColumnOrder: Dispatch<SetStateAction<ColumnOrderState>>;
  rowHeight: RowHeight;
  setRowHeight: (rowHeight: RowHeight) => void;
  customRowHeight: CustomRowHeightControl;
  filterState: FilterState;
  orderByState: OrderByState;
  viewConfig: NonNullable<
    ComponentProps<typeof DataTableToolbar<RuleTableRow, unknown>>["viewConfig"]
  >;
}) {
  return (
    <DataTableToolbar
      columns={columns}
      filterState={filterState}
      orderByState={orderByState}
      currentSearchQuery={currentQuery}
      viewConfig={viewConfig}
      columnVisibility={columnVisibility}
      setColumnVisibility={setColumnVisibility}
      columnOrder={columnOrder}
      setColumnOrder={setColumnOrder}
      rowHeight={rowHeight}
      setRowHeight={setRowHeight}
      customRowHeight={customRowHeight}
    />
  );
}
