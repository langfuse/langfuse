import { type RowData } from "@tanstack/react-table";

import { Tag } from "@/src/components/design-system/Tag/Tag.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

/** A single value rendered as a filled, mono `Tag`, e.g. an environment. */
export function createTagTableColumn<TData extends RowData>({
  nullValue,
  ...options
}: TableColumnOptions<TData, string> & { nullValue?: string }) {
  return createTableColumn<TData, string>({
    ...options,
    loadingCell: <div className="bg-skeleton h-5 w-16 shrink-0 rounded-sm" />,
    renderCell: (value) => {
      if (!value) {
        return nullValue ? (
          <span className="block w-full truncate" title={nullValue}>
            {nullValue}
          </span>
        ) : null;
      }

      return <Tag text={value} />;
    },
  });
}
