import { type CellContext, type RowData } from "@tanstack/react-table";
import { MoreVertical } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton.pure";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createDropdownTableColumn<
  TData extends RowData,
  TValue = unknown,
>({
  getMenuItems,
  menuTitle,
  ...options
}: TableColumnOptions<TData, TValue> & {
  menuTitle?: string;
  getMenuItems: (
    value: TValue | null | undefined,
    context: CellContext<TData, TValue | null | undefined>,
  ) => DropdownMenuItemDefinition[];
}) {
  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell: <div className="bg-skeleton h-7 w-7 shrink-0 rounded-md" />,
    renderCell: (value, context) => {
      const items = getMenuItems(value, context);
      if (items.length === 0) return null;

      return (
        <div
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.stopPropagation();
          }}
        >
          <DropdownMenu items={items} placement="bottom-end" title={menuTitle}>
            {({ getTriggerProps }) => (
              <IconButton
                icon={MoreVertical}
                label="Open menu"
                {...getTriggerProps()}
              />
            )}
          </DropdownMenu>
        </div>
      );
    },
  });
}
