import { type CellContext, type RowData } from "@tanstack/react-table";
import { MoreVertical } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
// eslint-disable-next-line boundaries/dependencies -- Existing row action menu controller.
import { DropdownMenuController } from "@/src/components/ui/dropdown-menu";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn";

export function createDropdownTableColumn<
  TData extends RowData,
  TValue = unknown,
>({
  renderMenu,
  ...options
}: TableColumnOptions<TData, TValue> & {
  renderMenu: (
    value: TValue | null | undefined,
    context: CellContext<TData, TValue | null | undefined>,
  ) => React.ReactNode;
}) {
  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell: <div className="bg-skeleton h-8 w-8 shrink-0 rounded-md" />,
    renderCell: (value, context) => {
      const items = renderMenu(value, context);
      if (!items) return null;

      return (
        <div onClick={(event) => event.stopPropagation()}>
          <DropdownMenuController align="end" renderMenu={() => items}>
            {({ Trigger }) => (
              <Trigger asChild>
                <IconButton icon={MoreVertical} label="Open menu" />
              </Trigger>
            )}
          </DropdownMenuController>
        </div>
      );
    },
  });
}
