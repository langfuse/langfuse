/* eslint-disable react/no-unstable-nested-components */
import { clsx } from "clsx";
// eslint-disable-next-line no-restricted-imports -- Preserve precedence when merging caller-supplied column classes.
import { twMerge } from "tailwind-merge";
import { type OrderByState } from "@langfuse/shared";
import {
  type Column,
  type ColumnDef,
  type ColumnOrderState,
  type ColumnPinningState,
  type OnChangeFn,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, MoreVertical } from "@langfuse/icons";
import { type ComponentProps, type CSSProperties, useMemo } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { useHorizontalScrollEdges } from "@/src/components/design-system/table/hooks/useHorizontalScrollEdges";
// eslint-disable-next-line boundaries/dependencies -- Existing column help popup.
import DocPopup, { DocPopupTrigger } from "@/src/components/layouts/doc-popup";

const INTERACTIVE_ROW_CLICK_SELECTOR =
  "a, button, input, select, textarea, summary, [role='button'], [role='link'], [data-row-click-ignore]";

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
}: TableProps<TData>) {
  const tableColumns = useMemo<ColumnDef<TData>[]>(() => {
    if (!actions && !primaryAction) return columns;

    const hasPrimaryAction = Boolean(primaryAction);
    const hasActions = Boolean(actions);
    const actionsColumnSize = (() => {
      if (hasPrimaryAction && hasActions) return 136;
      if (hasPrimaryAction) return 112;
      return 48;
    })();
    const hideColumnBelowMd =
      actionsVisibility === "belowMd" && !hasPrimaryAction;

    return [
      ...columns,
      {
        id: "__actions",
        header: "",
        size: actionsColumnSize,
        enableResizing: false,
        isPinnedRight: true,
        headerClassName: clsx("text-right", hideColumnBelowMd && "md:hidden"),
        cellClassName: clsx("text-right", hideColumnBelowMd && "md:hidden"),
        cell: ({ row }) => {
          const primary = primaryAction?.(row.original) ?? null;
          const items = actions ? actions(row.original) : null;

          return (
            <div
              className="ml-auto flex items-center justify-end gap-1"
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
        },
        loadingCell: (
          <TableActionsLoadingCell
            hasPrimaryAction={hasPrimaryAction}
            hasActions={hasActions}
          />
        ),
      },
    ];
  }, [
    actions,
    actionsDisabledReason,
    actionsVisibility,
    columns,
    primaryAction,
  ]);
  const columnPinning = useMemo<ColumnPinningState>(
    () => ({
      left: getPinnedColumnIds(tableColumns, "left"),
      right: getPinnedColumnIds(tableColumns, "right"),
    }),
    [tableColumns],
  );
  const table = useReactTable({
    enableColumnResizing,
    data: data.status === "success" ? data.data : NO_ROWS,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row, index) =>
      "id" in row && typeof row.id === "string" ? row.id : String(index),
    columnResizeMode: "onChange",
    state: { columnVisibility, columnOrder, columnPinning },
    onColumnVisibilityChange,
    onColumnOrderChange,
  });

  const visibleColumns = table.getVisibleLeafColumns();
  const scrollEdges = useHorizontalScrollEdges<HTMLDivElement>();
  const minWidthStyle = getFlexTableMinWidthStyle(visibleColumns);

  return (
    <div className="flex w-full max-w-full flex-1 flex-col overflow-auto">
      <div
        ref={scrollEdges.register}
        className={clsx(
          "relative min-h-full w-full overflow-auto",
          topBorder && "border-t",
        )}
      >
        <table
          aria-label={tableName}
          className={clsx(
            "w-full table-fixed border-separate border-spacing-0 space-y-4 overflow-auto text-sm",
            minWidthStyle &&
              "min-w-(--table-min-width) md:min-w-(--table-min-width-md)",
          )}
          style={minWidthStyle}
        >
          <thead className="sticky top-0 z-20 [&_tr]:border-b">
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
                  const pinned = getPinnedCellProps(header.column, scrollEdges);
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
                          pinned.className,
                        ),
                      )}
                      style={{
                        width: column.isFlexWidth ? "auto" : header.getSize(),
                        ...pinned.style,
                      }}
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
                  className={rowHeightClasses[rowHeight ?? "s"]}
                  aria-hidden="true"
                >
                  {visibleColumns.map((column, columnIndex) => {
                    const loadingCell = column.columnDef.loadingCell;
                    const pinned = getPinnedCellProps(column, scrollEdges);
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
                            pinned.className &&
                              clsx(pinned.className, "bg-surface"),
                          ),
                        )}
                        style={pinned.style}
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
                      selectedRowId === row.id && "bg-muted",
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
                      const pinned = getPinnedCellProps(
                        cell.column,
                        scrollEdges,
                      );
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
                              // Opaque, so scrolled cells stay hidden beneath.
                              pinned.className &&
                                clsx(
                                  pinned.className,
                                  "group-hover/row:bg-accent transition-colors",
                                  selectedRowId === row.id
                                    ? "bg-muted"
                                    : "bg-surface",
                                ),
                            ),
                          )}
                          style={pinned.style}
                        >
                          <div
                            className={clsx(
                              "flex min-w-0 items-center",
                              rowHeight === "s" && "h-8",
                              rowHeight === "m" && "h-20",
                              rowHeight === "l" && "h-60",
                            )}
                          >
                            {flexRender(column.cell, cell.getContext())}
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
                    className="text-muted-foreground h-24 border-b p-2 text-center align-middle"
                  >
                    {noResultsMessage}
                  </td>
                </tr>
              )}
          </tbody>
        </table>
      </div>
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

function getPinnedColumnIds<TData>(
  columns: ColumnDef<TData>[],
  side: "left" | "right",
) {
  return columns.flatMap((column) => {
    const isPinned =
      side === "left" ? column.isPinnedLeft : column.isPinnedRight;
    const id =
      column.id ??
      ("accessorKey" in column && typeof column.accessorKey === "string"
        ? column.accessorKey
        : undefined);
    return isPinned && id ? [id] : [];
  });
}

/** The outermost pinned column draws a separator only while content scrolls beneath it. */
function getPinnedCellProps<TData>(
  column: Column<TData>,
  scrollEdges: { start: boolean; end: boolean },
) {
  const side = column.getIsPinned();
  if (side === "left") {
    return {
      className: clsx(
        "sticky z-1",
        scrollEdges.start &&
          column.getIsLastColumn("left") &&
          "shadow-[inset_-1px_0_0_var(--color-border)]",
      ),
      style: { left: column.getStart("left") },
    };
  }
  if (side === "right") {
    return {
      className: clsx(
        "sticky z-1",
        scrollEdges.end &&
          column.getIsFirstColumn("right") &&
          "shadow-[inset_1px_0_0_var(--color-border)]",
      ),
      style: { right: column.getAfter("right") },
    };
  }
  return { className: undefined, style: undefined };
}

/**
 * A flex column takes `width: auto`, which collapses to nothing once fixed
 * columns fill the table. A minimum table width of every column's size keeps
 * the flex column at its own size and scrolls the table instead. Columns hidden
 * below md only count from md up.
 */
function getFlexTableMinWidthStyle<TData>(columns: Column<TData>[]) {
  if (!columns.some((column) => column.columnDef.isFlexWidth)) return undefined;

  const sumSizes = (sizedColumns: Column<TData>[]) =>
    sizedColumns.reduce((total, column) => total + column.getSize(), 0);
  const style: CSSProperties & {
    "--table-min-width": string;
    "--table-min-width-md": string;
  } = {
    "--table-min-width": `${sumSizes(columns.filter((column) => !column.columnDef.hideBelowMd))}px`,
    "--table-min-width-md": `${sumSizes(columns)}px`,
  };
  return style;
}
