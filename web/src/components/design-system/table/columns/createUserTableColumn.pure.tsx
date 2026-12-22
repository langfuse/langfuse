import { type CellContext, type RowData } from "@tanstack/react-table";

import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue.pure";
import {
  UserTableCell,
  type UserTableColumnValue,
} from "@/src/components/design-system/table/components/UserTableCell/UserTableCell.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

const UNKNOWN_USER_VALUE = "Unknown user";

type UserTableColumnPresentation = { variant: "avatar" } | { variant: "text" };
type UserTableColumnCell =
  | { type: "loading" }
  | { type: "user"; user: UserTableColumnValue }
  | undefined;

function renderAbsentUser(placeholder: string | undefined) {
  if (placeholder === undefined) return <EmptyValue />;
  if (!placeholder) return null;
  return (
    <span className="block w-full truncate" title={placeholder}>
      {placeholder}
    </span>
  );
}

export function createUserTableColumn<
  TData extends RowData,
  TValue extends UserTableColumnValue = UserTableColumnValue,
>({
  getUser,
  emptyValue,
  nullValue,
  variant,
  ...options
}: TableColumnOptions<TData, TValue> &
  UserTableColumnPresentation & {
    /**
     * A word for a user whose identity is unknown, e.g. "Unknown". Defaults to
     * "Unknown user".
     */
    emptyValue?: string;
    /**
     * What a row without a user shows. Falls back to `emptyValue`, then to the
     * shared empty placeholder.
     */
    nullValue?: string;
    /**
     * Return undefined when the row has no associated user. Return a user with
     * an empty object when a user exists but their identity is unknown.
     */
    getUser?: (
      value: TValue | null | undefined,
      context: CellContext<TData, TValue | null | undefined>,
    ) => UserTableColumnCell;
  }) {
  const loadingCell = (
    <UserTableCell variant="loading" presentation={variant} />
  );

  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell,
    renderCell: (value, context) => {
      let cell: UserTableColumnCell;
      if (getUser) {
        cell = getUser(value, context);
      } else if (value !== null && value !== undefined) {
        cell = { type: "user", user: value };
      }

      if (!cell) return renderAbsentUser(nullValue ?? emptyValue);
      if (cell.type === "loading") return loadingCell;

      return (
        <UserTableCell
          user={cell.user}
          variant={variant}
          emptyValue={emptyValue ?? UNKNOWN_USER_VALUE}
        />
      );
    },
  });
}
