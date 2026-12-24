import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { type CellContext, type RowData } from "@tanstack/react-table";

import { IdTableCell } from "@/src/components/design-system/table/components/IdTableCell/IdTableCell.pure";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createIdTableColumn<TData extends RowData>(
  options: TableColumnOptions<TData, string> & {
    /**
     * A word to show instead of the shared empty treatment, e.g. "Unknown".
     * An empty string keeps the cell deliberately blank.
     */
    /**
     * A word to show instead of the shared empty treatment, e.g. "Unknown".
     * An empty string keeps the cell deliberately blank.
     */
    emptyValue?: string;
    getValue?: (
      value: string | null | undefined,
      context: CellContext<TData, string | null | undefined>,
    ) => string | undefined;
  },
) {
  const { emptyValue, getValue } = options;

  return createTableColumn<TData, string>({
    ...options,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (value, context) => {
      const resolvedValue = getValue ? getValue(value, context) : value;
      const displayValue = resolvedValue || emptyValue;

      // Not routed through IdTableCell: a placeholder is not an id, so it must
      // not arrive with an id's affordances (monospace, click-to-copy).
      if (!displayValue) return emptyValue === "" ? null : <EmptyValue />;
      return <IdTableCell value={displayValue} />;
    },
  });
}
