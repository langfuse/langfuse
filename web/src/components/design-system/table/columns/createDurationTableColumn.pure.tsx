import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { type RowData } from "@tanstack/react-table";

import { formatIntervalSeconds } from "@/src/fns/formatting/formatIntervalSeconds.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createDurationTableColumn<TData extends RowData>(
  options: TableColumnOptions<TData, number>,
) {
  return createTableColumn<TData, number>({
    ...options,
    loadingCell: <SkeletonText length={8} />,
    renderCell: (value) =>
      value === null || value === undefined ? null : (
        <span>{formatIntervalSeconds(value)}</span>
      ),
  });
}
