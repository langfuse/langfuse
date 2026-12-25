import { clsx } from "clsx";
// eslint-disable-next-line no-restricted-imports -- Preserve precedence when merging caller-supplied column classes.
import { twMerge } from "tailwind-merge";
import { type OrderByState } from "@langfuse/shared";
import {
  type ColumnDef,
  type ColumnOrderState,
  type OnChangeFn,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  type IconComponent,
  MoreVertical,
} from "@langfuse/icons";
import { type ComponentProps, useMemo } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  SelectionBar,
  type SelectionBarProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar";
import { useHorizontalOverflowEnd } from "@/src/components/design-system/table/hooks/useHorizontalOverflowEnd";
// eslint-disable-next-line boundaries/dependencies -- Existing column help popup.
import DocPopup, { DocPopupTrigger } from "@/src/components/layouts/doc-popup";

const INTERACTIVE_ROW_CLICK_SELECTOR =
  "a, button, input, select, textarea, summary, [role='button'], [role='link'], [data-row-click-ignore]";
const ACTIONS_COLUMN_ID = "__actions";

const LOADING_TEXT_LENGTHS = [14, 10, 12, 16] as const;

function shouldIgnoreRowClickTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(INTERACTIVE_ROW_CLICK_SELECTOR));
}

export type AsyncTableData<T> =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "success"; data: T };

type TablePrimaryAction = {
  text: string;
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
  loading?: boolean;
};

type TableEmptyStateIconTone = "blue" | "violet" | "yellow" | "neutral";

type TableEmptyStateIconBadge = {
  icon: IconComponent;
  tone?: TableEmptyStateIconTone;
};

type TableEmptyStateAction = {
  text: string;
  icon?: IconComponent;
  variant?: "primary" | "secondary" | "outline";
  disabled?: boolean;
  disabledReason?: string;
} & (
  | {
      onClick: () => void;
      loading?: boolean;
      href?: never;
      menu?: never;
    }
  | {
      href: string;
      onClick?: never;
      loading?: never;
      menu?: never;
    }
  | {
      menu: Omit<ComponentProps<typeof DropdownMenu>, "children">;
      onClick?: never;
      loading?: never;
      href?: never;
    }
);

type TableEmptyState =
  | {
      status: "empty";
      title: string;
      description?: string;
      /** Icon badges rendered above the title; fanned when multiple are passed. */
      icons?: readonly TableEmptyStateIconBadge[];
      action?: TableEmptyStateAction;
    }
  | {
      status: "error";
      /** Renders `InlineErrorState` inside the empty row when a dependent query failed. */
      error: ComponentProps<typeof InlineErrorState>;
    };

export interface TableProps<TData> {
  tableName: string;
  columns: ColumnDef<TData>[];
  primaryAction?: (row: TData) => TablePrimaryAction | null | undefined;
  actions?: (row: TData) => ComponentProps<typeof DropdownMenu>["items"];
  actionsDisabledReason?: string;
  /** `belowMd` for a menu that replaces inline action columns hidden below md. */
  actionsVisibility?: "always" | "belowMd";
  data: AsyncTableData<TData[]>;
  orderBy?: OrderByState;
  setOrderBy?: (state: OrderByState) => void;
  loadingRowCount?: number;
  noResultsMessage?: string | null;
  /** Structured empty state rendered inside the table body when there are no rows. */
  emptyState?: TableEmptyState | null;
  onRowClick?: (row: TData, event?: React.MouseEvent) => void;
  isRowClickable?: (row: TData) => boolean;
  getRowLabel?: (row: TData) => string;
  selectedRowId?: string | null;
  columnVisibility?: VisibilityState;
  onColumnVisibilityChange?: OnChangeFn<VisibilityState>;
  columnOrder?: ColumnOrderState;
  onColumnOrderChange?: OnChangeFn<ColumnOrderState>;
  rowHeight?: "s" | "m" | "l";
  enableColumnResizing?: boolean;
  /** `false` for a table that sits directly under a divider, such as page tabs. */
  topBorder?: boolean;
  /** `muted` paints the header row darker than the body. */
  headerTone?: "muted";
  /** Attached above the header. Null when nothing is selected. */
  selectionBar?: SelectionBarProps | null;
}

// A new empty array on every loading render counts as new data, and TanStack
// then resets pagination in a microtask, which renders again: an endless loop
// once a column reads the row model while loading.
const NO_ROWS: never[] = [];
const rowHeightClasses = {
  s: "h-12",
  m: "h-24",
  l: "h-64",
};

export function Table<TData extends object>({
  tableName,
  columns,
  primaryAction,
  actions,
  actionsDisabledReason,
  actionsVisibility = "always",
  data,
  orderBy,
  setOrderBy,
  loadingRowCount = 8,
  noResultsMessage = "No results",
  emptyState,
  onRowClick,
  isRowClickable,
  getRowLabel,
  selectedRowId,
  columnVisibility,
  onColumnVisibilityChange,
  columnOrder,
  onColumnOrderChange,
  rowHeight,
  enableColumnResizing = true,
  topBorder = true,
  headerTone,
  selectionBar,
}: TableProps<TData>) {
  const hasPrimaryAction = Boolean(primaryAction);
  const hasActions = Boolean(actions);
  const tableColumns = useMemo<ColumnDef<TData>[]>(() => {
    if (!hasActions && !hasPrimaryAction) return columns;

    const actionsColumnSize = (() => {
      if (hasPrimaryAction && hasActions) return 136;
      if (hasPrimaryAction) return 112;
      // The 24px overflow menu plus the cell's 8px padding on both sides.
      return 40;
    })();
    const hideColumnBelowMd =
      actionsVisibility === "belowMd" && !hasPrimaryAction;

    return [
      ...columns,
      {
        id: ACTIONS_COLUMN_ID,
        header: "",
        size: actionsColumnSize,
        enableResizing: false,
        // Sticks to the right edge, with a separator only while columns scroll
        // beneath it. Cells inherit the row's background to stay opaque.
        headerClassName: clsx(
          "sticky right-0 z-1 text-right group-data-overflow-end/table:shadow-[inset_1px_0_0_var(--color-border)]",
          hideColumnBelowMd && "md:hidden",
        ),
        cellClassName: clsx(
          "sticky right-0 z-1 bg-inherit text-right group-data-overflow-end/table:shadow-[inset_1px_0_0_var(--color-border)]",
          hideColumnBelowMd && "md:hidden",
        ),
        loadingCell: (
          <TableActionsLoadingCell
            hasPrimaryAction={hasPrimaryAction}
            hasActions={hasActions}
          />
        ),
      },
    ];
  }, [actionsVisibility, columns, hasActions, hasPrimaryAction]);
  const table = useReactTable({
    enableColumnResizing,
    data: data.status === "success" ? data.data : NO_ROWS,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row, index) =>
      "id" in row && typeof row.id === "string" ? row.id : String(index),
    columnResizeMode: "onChange",
    state: { columnVisibility, columnOrder },
    onColumnVisibilityChange,
    onColumnOrderChange,
  });

  const visibleColumns = table.getVisibleLeafColumns();
  const overflow = useHorizontalOverflowEnd<HTMLDivElement>();
  const hasSelectionBar = selectionBar != null;

  return (
    <div className="flex w-full max-w-full flex-1 flex-col overflow-auto">
      <div
        ref={overflow.register}
        className={clsx(
          "relative min-h-full w-full overflow-auto @container",
          topBorder && "border-t",
        )}
      >
        {hasSelectionBar ? (
          <div className="sticky top-0 left-0 z-20">
            <div className="w-[100cqw]">
              <SelectionBar {...selectionBar} />
            </div>
          </div>
        ) : null}
        <table
          aria-label={tableName}
          data-overflow-end={overflow.isOverflowingEnd ? "" : undefined}
          className="group/table w-full table-fixed border-separate border-spacing-0 space-y-4 overflow-auto text-sm"
        >
          <thead
            className={
              hasSelectionBar
                ? "sticky top-9 z-20 [&_tr]:border-b"
                : "sticky top-0 z-20 [&_tr]:border-b"
            }
          >
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id} className="border-b transition-colors">
                {headerGroup.headers.map((header) => {
                  const column = header.column.columnDef;
                  const isSortable = Boolean(
                    column.enableSorting && setOrderBy,
                  );
                  const isSorted = orderBy?.column === header.column.id;
                  const headerTitle =
                    typeof column.header === "string"
                      ? column.header
                      : undefined;
                  let ariaSort: React.AriaAttributes["aria-sort"];
                  if (isSortable) ariaSort = "none";
                  if (isSorted && orderBy.order === "ASC") {
                    ariaSort = "ascending";
                  }
                  if (isSorted && orderBy.order === "DESC") {
                    ariaSort = "descending";
                  }

                  return (
                    <th
                      key={header.id}
                      aria-sort={ariaSort}
                      className={twMerge(
                        clsx(
                          "group text-muted-foreground relative h-10 border-b p-2 text-left align-middle font-bold",
                          headerTone === "muted" ? "bg-muted" : "bg-surface",
                          column.headerClassName,
                          column.hideBelowMd && "hidden md:table-cell",
                        ),
                      )}
                      style={{ width: header.getSize() }}
                    >
                      <div className="flex min-w-0 items-center select-none">
                        {!header.isPlaceholder && !isSortable && (
                          <span
                            className="truncate leading-normal"
                            title={headerTitle}
                          >
                            {flexRender(column.header, header.getContext())}
                          </span>
                        )}
                        {!header.isPlaceholder && isSortable && setOrderBy && (
                          <button
                            type="button"
                            aria-label={`Sort by ${headerTitle ?? header.column.id}`}
                            className="hover:text-foreground focus-visible:ring-ring group/sort flex min-w-0 cursor-pointer items-center rounded-sm outline-none focus-visible:ring-2"
                            onClick={() => {
                              if (!isSorted) {
                                setOrderBy({
                                  column: header.column.id,
                                  order: "DESC",
                                });
                                return;
                              }
                              if (orderBy.order === "DESC") {
                                setOrderBy({
                                  column: header.column.id,
                                  order: "ASC",
                                });
                                return;
                              }
                              setOrderBy(null);
                            }}
                          >
                            <span
                              className="truncate leading-normal"
                              title={headerTitle}
                            >
                              {flexRender(column.header, header.getContext())}
                            </span>
                            {!isSorted && (
                              <ArrowUpDown
                                size="sm"
                                __rawClassName="ml-1.5 opacity-40 transition-opacity group-hover/sort:opacity-70"
                                aria-hidden="true"
                              />
                            )}
                            {isSorted && orderBy.order === "ASC" && (
                              <ArrowUp
                                size="sm"
                                __rawClassName="ml-1.5"
                                aria-hidden="true"
                              />
                            )}
                            {isSorted && orderBy.order === "DESC" && (
                              <ArrowDown
                                size="sm"
                                __rawClassName="ml-1.5"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        )}
                        {column.headerTooltip && (
                          <DocPopup
                            description={column.headerTooltip.description}
                            href={column.headerTooltip.href}
                          >
                            {({ getTriggerProps }) => (
                              <DocPopupTrigger
                                triggerProps={getTriggerProps()}
                              />
                            )}
                          </DocPopup>
                        )}
                      </div>
                      {header.column.getCanResize() && (
                        <button
                          type="button"
                          aria-label={`Resize ${headerTitle ?? header.column.id} column`}
                          tabIndex={-1}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            header.column.resetSize();
                          }}
                          onMouseDown={header.getResizeHandler()}
                          onTouchStart={header.getResizeHandler()}
                          className={clsx(
                            "absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none select-none group-hover:opacity-100",
                            header.column.getIsResizing()
                              ? "bg-primary-accent opacity-100"
                              : "bg-secondary opacity-0",
                          )}
                        />
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="text-xs [&_tr:last-child_td]:border-b-0">
            {data.status === "loading" &&
              Array.from({ length: loadingRowCount }).map((_, rowIndex) => (
                <tr
                  key={`loading-row-${rowIndex}`}
                  className={clsx(
                    "bg-surface",
                    rowHeightClasses[rowHeight ?? "s"],
                  )}
                  aria-hidden="true"
                >
                  {visibleColumns.map((column, columnIndex) => {
                    const loadingCell = column.columnDef.loadingCell;
                    return (
                      <td
                        key={column.id}
                        className={twMerge(
                          clsx(
                            "h-full overflow-hidden border-b align-middle text-xs whitespace-nowrap",
                            column.columnDef.cellPadding === "none"
                              ? "p-0"
                              : "p-2",
                            column.columnDef.cellClassName,
                            column.columnDef.sensitive && "ph-no-capture",
                            column.columnDef.hideBelowMd &&
                              "hidden md:table-cell",
                          ),
                        )}
                      >
                        <div className="flex min-w-0 items-center">
                          {typeof loadingCell === "function" && loadingCell()}
                          {typeof loadingCell !== "function" && loadingCell}
                          {loadingCell === undefined && (
                            <SkeletonText
                              length={
                                LOADING_TEXT_LENGTHS[
                                  (rowIndex + columnIndex) %
                                    LOADING_TEXT_LENGTHS.length
                                ]!
                              }
                            />
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            {data.status === "error" && (
              <tr className="hover:bg-transparent">
                <td
                  colSpan={visibleColumns.length}
                  className="text-destructive h-24 border-b p-2 text-center align-middle"
                >
                  {data.error}
                </td>
              </tr>
            )}
            {data.status === "success" &&
              table.getRowModel().rows.map((row) => {
                const handleRowClick =
                  isRowClickable?.(row.original) === false
                    ? undefined
                    : onRowClick;
                return (
                  <tr
                    key={row.id}
                    className={clsx(
                      "group/row hover:bg-accent transition-colors",
                      rowHeightClasses[rowHeight ?? "s"],
                      handleRowClick ? "cursor-pointer" : "cursor-default",
                      handleRowClick &&
                        "focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-[-2px]",
                      selectedRowId === row.id ? "bg-muted" : "bg-surface",
                    )}
                    tabIndex={handleRowClick ? 0 : undefined}
                    aria-label={getRowLabel?.(row.original)}
                    aria-keyshortcuts={
                      handleRowClick ? "Enter Space" : undefined
                    }
                    aria-selected={
                      selectedRowId === undefined
                        ? undefined
                        : selectedRowId === row.id
                    }
                    onClick={(event) => {
                      if (shouldIgnoreRowClickTarget(event.target)) return;
                      handleRowClick?.(row.original, event);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      if (!event.currentTarget.contains(event.target as Node))
                        return;
                      if (shouldIgnoreRowClickTarget(event.target)) return;
                      if (!handleRowClick) return;
                      event.preventDefault();
                      handleRowClick(row.original);
                    }}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const column = cell.column.columnDef;
                      return (
                        <td
                          key={cell.id}
                          className={twMerge(
                            clsx(
                              "h-full overflow-hidden border-b align-middle text-xs whitespace-nowrap",
                              column.cellPadding === "none" ? "p-0" : "p-2",
                              column.cellClassName,
                              column.sensitive && "ph-no-capture",
                              column.hideBelowMd && "hidden md:table-cell",
                            ),
                          )}
                        >
                          <div
                            className={clsx(
                              "flex min-w-0 items-center",
                              rowHeight === "s" && "h-8",
                              rowHeight === "m" && "h-20",
                              rowHeight === "l" && "h-60",
                            )}
                          >
                            {cell.column.id === ACTIONS_COLUMN_ID ? (
                              <TableRowActionsCell
                                row={row.original}
                                actions={actions}
                                primaryAction={primaryAction}
                                actionsDisabledReason={actionsDisabledReason}
                              />
                            ) : (
                              flexRender(column.cell, cell.getContext())
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            {data.status === "success" &&
              table.getRowModel().rows.length === 0 && (
                <tr className="hover:bg-transparent">
                  <td
                    colSpan={visibleColumns.length}
                    className={
                      emptyState
                        ? "p-2 text-center align-middle"
                        : "text-muted-foreground h-24 border-b p-2 text-center align-middle"
                    }
                  >
                    {emptyState ? (
                      <TableEmptyStateContent emptyState={emptyState} />
                    ) : (
                      noResultsMessage
                    )}
                  </td>
                </tr>
              )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const EMPTY_STATE_ICON_TONE_CLASSES: Record<TableEmptyStateIconTone, string> = {
  blue: "bg-light-blue text-dark-blue border-border-hairline shadow-xs",
  violet: "bg-light-violet text-dark-violet border-border-hairline shadow-xs",
  yellow: "bg-light-yellow text-dark-yellow border-border-hairline shadow-xs",
  neutral: "bg-muted text-muted-foreground border-border-hairline shadow-xs",
};

function getEmptyStateStackPositionClass(index: number, total: number): string {
  if (total === 3) {
    if (index === 0) return "-rotate-6";
    if (index === 1) return "relative z-1";
    return "rotate-6";
  }
  if (total === 2) {
    return index === 0 ? "-rotate-3" : "relative z-1 rotate-3";
  }
  return "";
}

function TableEmptyStateActionButton({
  action,
  isDisabled,
}: {
  action: TableEmptyStateAction;
  isDisabled: boolean;
}) {
  const variant = action.variant ?? "primary";
  if (action.menu !== undefined) {
    return (
      <DropdownMenu {...action.menu} disabled={isDisabled}>
        {({ getTriggerProps }) => (
          <Button
            text={action.text}
            icon={action.icon}
            variant={variant}
            disabled={isDisabled}
            {...getTriggerProps()}
          />
        )}
      </DropdownMenu>
    );
  }
  if (action.href !== undefined) {
    return (
      <Button
        text={action.text}
        icon={action.icon}
        variant={variant}
        href={action.href}
      />
    );
  }
  return (
    <Button
      text={action.text}
      icon={action.icon}
      variant={variant}
      disabled={isDisabled}
      loading={action.loading}
      onClick={action.onClick}
    />
  );
}

function TableEmptyStateActionControl({
  action,
}: {
  action: TableEmptyStateAction;
}) {
  const isDisabled = Boolean(action.disabled) || Boolean(action.disabledReason);
  const control = (
    <TableEmptyStateActionButton action={action} isDisabled={isDisabled} />
  );

  if (action.disabledReason) {
    return (
      <DisabledActionTooltip label={action.disabledReason}>
        {control}
      </DisabledActionTooltip>
    );
  }

  return control;
}

function TableEmptyStateIconStack({
  items,
}: {
  items: readonly TableEmptyStateIconBadge[];
}) {
  return (
    <div
      aria-hidden="true"
      className="flex items-center justify-center -space-x-1.5"
    >
      {items.map((item, index) => {
        const Icon = item.icon;
        return (
          <span
            key={index}
            className={clsx(
              "inline-flex size-8 items-center justify-center rounded-lg border",
              EMPTY_STATE_ICON_TONE_CLASSES[item.tone ?? "neutral"],
              getEmptyStateStackPositionClass(index, items.length),
            )}
          >
            <Icon size="base" />
          </span>
        );
      })}
    </div>
  );
}

function TableEmptyStateContent({
  emptyState,
}: {
  emptyState: TableEmptyState;
}) {
  switch (emptyState.status) {
    case "error":
      return (
        <div className="flex items-center justify-center px-4 py-8 text-left">
          <InlineErrorState {...emptyState.error} />
        </div>
      );
    case "empty": {
      const hasIcons =
        emptyState.icons !== undefined && emptyState.icons.length > 0;
      return (
        <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
          {hasIcons && emptyState.icons ? (
            <div className="mb-2">
              <TableEmptyStateIconStack items={emptyState.icons} />
            </div>
          ) : null}
          <h3 className="text-foreground text-base font-bold">
            {emptyState.title}
          </h3>
          {emptyState.description ? (
            <p className="text-muted-foreground max-w-sm text-sm">
              {emptyState.description}
            </p>
          ) : null}
          {emptyState.action ? (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <TableEmptyStateActionControl action={emptyState.action} />
            </div>
          ) : null}
        </div>
      );
    }
  }
}

function TableRowActionsCell<TData>({
  row,
  actions,
  primaryAction,
  actionsDisabledReason,
}: {
  row: TData;
  actions?: TableProps<TData>["actions"];
  primaryAction?: TableProps<TData>["primaryAction"];
  actionsDisabledReason?: string;
}) {
  const primary = primaryAction?.(row) ?? null;
  const items = actions ? actions(row) : null;

  return (
    <div
      className="flex w-full items-center justify-end gap-1"
      onClick={(event) => event.stopPropagation()}
    >
      {primary ? <TablePrimaryActionButton action={primary} /> : null}
      {items !== null ? (
        <TableRowOverflowMenu
          items={items}
          actionsDisabledReason={actionsDisabledReason}
        />
      ) : null}
    </div>
  );
}

function TablePrimaryActionButton({ action }: { action: TablePrimaryAction }) {
  const button = (
    <Button
      variant="outline"
      size="sm"
      text={action.text}
      disabled={action.disabled}
      loading={action.loading}
      onClick={action.onClick}
    />
  );

  if (action.disabled && action.disabledReason) {
    return (
      <DisabledActionTooltip label={action.disabledReason}>
        {button}
      </DisabledActionTooltip>
    );
  }

  return button;
}

function TableRowOverflowMenu({
  items,
  actionsDisabledReason,
}: {
  items: ComponentProps<typeof DropdownMenu>["items"];
  actionsDisabledReason?: string;
}) {
  if (items.length === 0 && actionsDisabledReason) {
    return (
      <div className="flex size-6 items-center justify-end">
        <Tooltip label={actionsDisabledReason}>
          {({ getTriggerProps }) => (
            <span
              {...getTriggerProps()}
              className="inline-flex cursor-not-allowed [&>button]:pointer-events-none"
            >
              <IconButton
                icon={MoreVertical}
                label="Open actions menu"
                size="sm"
                variant="subtle"
                disabled
              />
            </span>
          )}
        </Tooltip>
      </div>
    );
  }

  return (
    <div className="flex size-6 items-center justify-end">
      <DropdownMenu items={items} placement="bottom-end">
        {({ getTriggerProps }) => (
          <IconButton
            icon={MoreVertical}
            label="Open actions menu"
            size="sm"
            variant="subtle"
            {...getTriggerProps()}
            disabled={items.length === 0}
          />
        )}
      </DropdownMenu>
    </div>
  );
}

function TableActionsLoadingCell({
  hasPrimaryAction,
  hasActions,
}: {
  hasPrimaryAction: boolean;
  hasActions: boolean;
}) {
  const overflowSkeleton = (
    <div className="flex h-4 w-6 items-center justify-center">
      <MoreVertical
        size="base"
        __rawClassName="text-muted-foreground/30 animate-pulse"
        aria-hidden="true"
      />
    </div>
  );

  if (!hasPrimaryAction) {
    return (
      <div className="flex w-full items-center justify-end">
        {overflowSkeleton}
      </div>
    );
  }

  return (
    <div className="flex w-full items-center justify-end gap-1">
      <div className="bg-skeleton h-7 w-16 rounded-md" />
      {hasActions ? overflowSkeleton : null}
    </div>
  );
}
