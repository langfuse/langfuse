import { type RowData } from "@tanstack/react-table";

import { LangfuseEntityBadge } from "@/src/components/design-system/LangfuseEntityBadge/LangfuseEntityBadge.pure";
import { type LangfuseItemType } from "@/src/components/design-system/LangfuseEntityTypeIcon/LangfuseEntityTypeIcon.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createLangfuseEntityBadgeTableColumn<TData extends RowData>(
  options: TableColumnOptions<TData, LangfuseItemType>,
) {
  return createTableColumn<TData, LangfuseItemType>({
    ...options,
    loadingCell: <div className="bg-skeleton h-5 w-6 shrink-0 rounded-md" />,
    renderCell: (value) =>
      value ? (
        <div className="flex items-center gap-1">
          <LangfuseEntityBadge type={value} />
        </div>
      ) : null,
  });
}
