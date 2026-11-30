import { type RowData, type ColumnDef } from "@tanstack/react-table";

export type DataTableCellPadding =
  | "compact"
  | "comfortable"
  | "relaxed"
  | "none";
export type DataTableCellBackground = "gray" | "green";

declare module "@tanstack/react-table" {
  // extends tanstack ColumnDef to include additional properties
  interface ColumnDefBase<TData extends RowData, TValue = unknown> {
    defaultHidden?: boolean;
    headerTooltip?: {
      description: React.ReactNode;
      href?: string;
    };
    /**
     * Render the header as a block instead of one truncated line, for a header
     * that carries more than the column's name (e.g. a score column's
     * aggregate over the rows in view).
     */
    headerBlock?: boolean;
    /**
     * Plain-text name of the column, for surfaces that want a label rather than
     * the rendered header — the column picker. Only needed when `header` is not
     * a string.
     */
    headerLabel?: string;
    /** Allow restored sorts while a custom header provides another action. */
    enableHeaderSorting?: boolean;
    /** Stateful header content; `header` remains the plain column label. */
    headerContent?: React.ReactNode;
    isFixedPosition?: boolean; // if true, column cannot be reordered
    isPinnedLeft?: boolean; // if true, column will be pinned to left side
    isPinnedRight?: boolean; // if true, column will be pinned to right side
    isFlexWidth?: boolean; // if true, column absorbs leftover space (one per table)
    loadingCell?: React.ReactNode | (() => React.ReactNode);
    cellPadding?: DataTableCellPadding;
    cellBackground?: DataTableCellBackground;
    cellClassName?: string;
    sensitive?: boolean;
    headerClassName?: string;
    hideBelowMd?: boolean;
  }
}

// limits types of defined tanstack ColumnDef properties to specific subset of tanstack type union
export type LangfuseColumnDef<
  TData extends RowData,
  TValue = unknown,
> = ColumnDef<TData, TValue> & {
  // Enforce langfuse columns to be of type 'AccessorKeyColumnDefBase' with 'accessorKey' property of type string
  accessorKey: string;
  // Enforce langfuse group columns to have children of type 'LangfuseColumnDef'
  columns?: LangfuseColumnDef<TData, TValue>[];
};

export interface AsyncTableData<T> {
  isLoading: boolean;
  isError: boolean;
  data?: T;
  error?: string;
}
