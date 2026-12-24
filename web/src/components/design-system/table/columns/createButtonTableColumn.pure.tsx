import { type CellContext, type RowData } from "@tanstack/react-table";
import { type ComponentProps } from "react";

import { Button } from "@/src/components/design-system/Button/Button.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createButtonTableColumn<TData extends RowData, TValue>({
  getButton,
  ...options
}: TableColumnOptions<TData, TValue> & {
  getButton: (context: CellContext<TData, TValue | null | undefined>) => {
    text: string;
    disabledReason?: string;
    onClick: () => void;
    disabled?: boolean;
    loading?: boolean;
  } & Pick<ComponentProps<typeof Button>, "variant" | "icon">;
}) {
  return createTableColumn<TData, TValue>({
    ...options,
    enableResizing: false,
    loadingCell: <div className="bg-skeleton h-7 w-16 rounded-md" />,
    renderCell: (_, context) => {
      const { disabledReason, ...buttonProps } = getButton(context);
      return (
        <div title={buttonProps.disabled ? disabledReason : undefined}>
          <Button size="sm" {...buttonProps} />
        </div>
      );
    },
  });
}
