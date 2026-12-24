import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { type CellContext, type RowData } from "@tanstack/react-table";

import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue.pure";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createNumberTableColumn<
  TData extends RowData,
  TValue extends number | bigint = number,
>({
  emptyValue,
  formatter,
  getValue,
  ...options
}: TableColumnOptions<TData, TValue> & {
  /**
   * A word to show instead of the shared empty treatment, e.g. "Unknown".
   * An empty string keeps the cell deliberately blank.
   */
  emptyValue?: string;
  formatter?: (
    value: TValue,
    context: CellContext<TData, TValue | null | undefined>,
  ) => string;
  getValue?: (
    value: TValue | null | undefined,
    context: CellContext<TData, TValue | null | undefined>,
  ) => TValue | { type: "loading" } | undefined;
}) {
  const loadingCell = <SkeletonText length={8} />;

  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell,
    renderCell: (value, context) => {
      if (!getValue) {
        if (value === null || value === undefined)
          return emptyValue ?? <EmptyValue />;
        return (
          <span>{formatter?.(value, context) ?? formatNumber(value)}</span>
        );
      }

      const resolvedValue = getValue(value, context);

      if (resolvedValue === undefined) return emptyValue ?? <EmptyValue />;
      if (
        typeof resolvedValue !== "number" &&
        typeof resolvedValue !== "bigint"
      )
        return loadingCell;

      return (
        <span>
          {formatter?.(resolvedValue, context) ?? formatNumber(resolvedValue)}
        </span>
      );
    },
  });
}
