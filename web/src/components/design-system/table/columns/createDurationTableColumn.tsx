import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { type RowData } from "@tanstack/react-table";

import { formatIntervalSeconds } from "@/src/fns/formatting/formatIntervalSeconds.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn";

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
