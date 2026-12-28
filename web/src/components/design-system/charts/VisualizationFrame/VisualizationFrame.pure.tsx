import { clsx } from "clsx";
import { cva } from "class-variance-authority";
import { useEffect, useState, type ComponentProps } from "react";
import { Tooltip } from "../../Tooltip/Tooltip.pure";
import { ExpandToggle } from "../../ExpandToggle/ExpandToggle.pure";
import { useFitRowCount } from "./useFitRowCount.pure";
import { LineChart } from "../LineChart/LineChart.pure";
import { AreaChart } from "../AreaChart/AreaChart.pure";
import { BarChart } from "../BarChart/BarChart.pure";
import { HorizontalBarChart } from "../HorizontalBarChart/HorizontalBarChart.pure";
import { StackedBarChart } from "../StackedBarChart/StackedBarChart.pure";
import { GroupedBarChart } from "../GroupedBarChart/GroupedBarChart.pure";
import { PieChart } from "../PieChart/PieChart.pure";
import { HistogramChart } from "../HistogramChart/HistogramChart.pure";
import { ValueChart } from "../ValueChart/ValueChart.pure";
import { assertUnreachable } from "@/src/fns/assertUnreachable.pure";
import { Button } from "../../Button/Button.pure";
import { Spinner } from "../../Spinner/Spinner.pure";
import { CartesianChart } from "../internal/CartesianChart.pure";

const SLOW_QUERY_HINT_TEXT =
  "This query is taking longer than usual. Try reducing the time frame or adding more filters.";

function truncate(value: string, limit: number) {
  const codePoints = Array.from(value);
  return codePoints.length > limit
    ? codePoints.slice(0, limit).join("") + "..."
    : value;
}

const statusDescriptionVariants = cva("text-muted-foreground", {
  variants: {
    layout: {
      default: "text-sm",
      compact: "line-clamp-4 text-xs",
      tight: "line-clamp-3 text-xs",
    },
  },
  defaultVariants: { layout: "default" },
});

const loadingStackVariants = cva("flex flex-col", {
  variants: {
    layout: {
      default: "gap-4",
      compact: "gap-3",
      tight: "gap-2",
    },
  },
});

const loadingHintVariants = cva("text-muted-foreground text-left", {
  variants: {
    layout: {
      default: "line-clamp-3 min-h-10 text-xs leading-5",
      compact: "line-clamp-4 min-h-8 text-xs leading-4",
    },
  },
});

export type Visualization =
  | ({ type: "loading" } & ChartLoadingStateProps)
  | { type: "empty"; message?: string; description?: string; href?: string }
  | ({
      type: "error";
      title?: string;
      message: string;
      onRetry?: () => void;
    } & Pick<ChartLoadingStateProps, "layout">)
  | {
      type: "confirmation";
      title: string;
      description: string;
      actionLabel: string;
      onConfirm: () => void;
    }
  | ({ type: "line" } & SeriesOverflowProps & ComponentProps<typeof LineChart>)
  | ({ type: "area" } & SeriesOverflowProps & ComponentProps<typeof AreaChart>)
  | ({ type: "bar" } & ComponentProps<typeof BarChart>)
  | ({ type: "horizontal-bar" } & ComponentProps<typeof HorizontalBarChart>)
  | ({ type: "stacked-bar" } & SeriesOverflowProps &
      ComponentProps<typeof StackedBarChart>)
  | ({ type: "grouped-bar" } & SeriesOverflowProps &
      ComponentProps<typeof GroupedBarChart>)
  | ({ type: "pie" } & ComponentProps<typeof PieChart>)
  | ({ type: "histogram" } & ComponentProps<typeof HistogramChart>)
  | ({ type: "number" } & ComponentProps<typeof ValueChart>)
  | ({ type: "table" } & DataTableProps);

type SeriesOverflowProps = {
  seriesOverflow?: { visibleCount: number; totalCount: number };
};

export function VisualizationFrame({ content }: { content: Visualization }) {
  const seriesOverflow =
    content.type === "line" ||
    content.type === "area" ||
    content.type === "stacked-bar" ||
    content.type === "grouped-bar"
      ? content.seriesOverflow
      : undefined;
  const renderedContent = (() => {
    if (
      content.type === "empty" ||
      content.type === "error" ||
      content.type === "confirmation"
    )
      return <ChartStatusState content={content} />;
    if (content.type === "loading") return <ChartLoadingState {...content} />;
    if (content.type === "line") return <LineChart {...content} />;
    if (content.type === "area") return <AreaChart {...content} />;
    if (content.type === "bar") return <BarChart {...content} />;
    if (content.type === "horizontal-bar")
      return <HorizontalBarChart {...content} />;
    if (content.type === "stacked-bar") return <StackedBarChart {...content} />;
    if (content.type === "grouped-bar") return <GroupedBarChart {...content} />;
    if (content.type === "pie") return <PieChart {...content} />;
    if (content.type === "histogram") return <HistogramChart {...content} />;
    if (content.type === "number") return <ValueChart {...content} />;
    if (content.type === "table") return <DataTable {...content} />;
    return assertUnreachable(content);
  })();
  return (
    <div className="flex size-full min-h-0 min-w-0 flex-1 flex-col">
      {seriesOverflow &&
        seriesOverflow.totalCount > seriesOverflow.visibleCount && (
          <p className="text-muted-foreground shrink-0 pb-1 text-right text-xs">
            Showing top {seriesOverflow.visibleCount} of{" "}
            {seriesOverflow.totalCount} series
          </p>
        )}
      <div className="flex min-h-0 flex-1 flex-col">{renderedContent}</div>
    </div>
  );
}

function ChartStatusState({
  content,
}: {
  content: Extract<Visualization, { type: "empty" | "error" | "confirmation" }>;
}) {
  const layout = content.type === "error" ? content.layout : "default";
  const isTight = layout === "tight";
  const title = (() => {
    if (content.type === "confirmation") return content.title;
    if (content.type === "error")
      return content.title ?? "Query needs attention";
    return content.message ?? "No data";
  })();
  const description =
    content.type === "error" ? content.message : content.description;
  const isBareEmpty = content.type === "empty" && !description;
  const action = (() => {
    if (content.type === "confirmation")
      return { label: content.actionLabel, onClick: content.onConfirm };
    if (content.type === "error" && content.onRetry)
      return { label: "Retry", onClick: content.onRetry };
    return undefined;
  })();

  return (
    <div
      role="status"
      className="text-muted-foreground flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      <div className="m-auto w-full max-w-sm px-4 py-4 text-center">
        <div className="flex flex-col items-center gap-2">
          <div className="flex flex-col gap-1">
            <p
              className={clsx(
                isBareEmpty
                  ? "text-muted-foreground"
                  : "text-foreground font-bold",
                isTight ? "text-xs" : "text-sm",
              )}
            >
              {title}
            </p>
            {description && (
              <p className={statusDescriptionVariants({ layout })}>
                {description}
              </p>
            )}
          </div>
          {content.type === "empty" && content.href && (
            <a
              href={content.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm underline underline-offset-2"
            >
              Read docs
            </a>
          )}
          {action && (
            <div className="pt-1">
              <Button
                variant="outline"
                size="sm"
                text={action.label}
                onClick={action.onClick}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const DEFAULT_HINT_DELAY_MS = 2000;
const PROGRESS_REVEAL_DELAY_MS = 1000;

function formatRows(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

function QueryProgressBar({
  progress,
  layout = "default",
}: {
  progress: Extract<
    ChartLoadingStateProps["progress"],
    { type: "indeterminate" | "determinate" }
  >;
  layout?: "default" | "compact" | "tight";
}) {
  const hasProgress = progress.type === "determinate";
  const percent = hasProgress
    ? Math.max(0, Math.min(progress.fraction * 100, 100))
    : 0;
  const compactLayout = layout !== "default";
  return (
    <div className="w-full min-w-0">
      <div
        role="progressbar"
        aria-label="Query progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={hasProgress ? Math.round(percent) : undefined}
        className={clsx(
          "bg-muted/80 overflow-hidden rounded-full",
          compactLayout ? "h-1.5" : "h-2",
        )}
      >
        {hasProgress ? (
          <div
            className="bg-primary/60 h-full rounded-full transition-all duration-500 ease-out"
            style={{ width: `${percent}%` }}
          />
        ) : null}
      </div>
      {layout !== "tight" ? (
        <p
          className={clsx(
            "text-muted-foreground mt-2 tabular-nums",
            compactLayout ? "text-[11px] leading-4" : "text-xs",
          )}
        >
          {hasProgress
            ? `Reading ${formatRows(progress.read_rows)} / ~${formatRows(progress.total_rows_to_read)} rows`
            : "Reading query progress..."}
        </p>
      ) : null}
    </div>
  );
}

type ChartLoadingStateProps = {
  skeleton?: "chart" | "table" | "number" | "pie";
  columns?: DataTableProps["columns"];
  collapse?: DataTableProps["collapse"];
  compactYAxis?: boolean;
  hideXAxisLabels?: boolean;
  spinnerLabel?: string;
  hintText?: string;
  hintDelayMs?: number;
  showHintImmediately?: boolean;
  progress:
    | { type: "spinner" }
    | { type: "indeterminate" }
    | {
        type: "determinate";
        /** Completion fraction between 0 and 1. */
        fraction: number;
        read_rows: number;
        total_rows_to_read: number;
      };
  layout?: "default" | "compact" | "tight";
};

function DataTable(
  props:
    | (DataTableProps & { variant?: "default" })
    | (Partial<Pick<DataTableProps, "columns" | "collapse">> & {
        variant: "loading";
      }),
) {
  if (props.variant !== "loading") return <DataTableContent {...props} />;
  const {
    columns = [
      { id: "label", label: "" },
      { id: "value", label: "", align: "right" },
    ],
    collapse,
  } = props;
  return (
    <div aria-hidden="true" className="flex size-full min-h-0 flex-col">
      <DataTableContent
        loading
        columns={columns.map((column) => ({ ...column, onSort: undefined }))}
        collapse={collapse}
        rows={Array.from({ length: collapse?.expanded ?? 8 }, (_, row) => ({
          id: String(row),
          cells: columns.map((column) => ({
            columnId: column.id,
            value: "888888",
          })),
        }))}
      />
    </div>
  );
}

function ChartLoadingState(props: ChartLoadingStateProps) {
  return (
    <ChartLoadingStateContent
      key={String(props.progress.type !== "spinner")}
      {...props}
    />
  );
}

function ChartLoadingStateContent({
  skeleton = "chart",
  columns,
  collapse,
  spinnerLabel = "Loading chart data",
  compactYAxis,
  hideXAxisLabels,
  hintText = SLOW_QUERY_HINT_TEXT,
  hintDelayMs = DEFAULT_HINT_DELAY_MS,
  showHintImmediately = false,
  progress,
  layout = "default",
}: ChartLoadingStateProps) {
  const [showHint, setShowHint] = useState(false);
  const [showProgressPhase, setShowProgressPhase] = useState(false);
  const shouldShowProgress = progress.type !== "spinner";

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setShowHint(true), hintDelayMs);
    return () => window.clearTimeout(timeoutId);
  }, [hintDelayMs]);

  useEffect(() => {
    if (!shouldShowProgress) return;
    const timeoutId = window.setTimeout(
      () => setShowProgressPhase(true),
      PROGRESS_REVEAL_DELAY_MS,
    );
    return () => window.clearTimeout(timeoutId);
  }, [shouldShowProgress]);

  if (progress.type === "spinner" || !showProgressPhase) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={spinnerLabel}
        className="text-muted-foreground relative flex h-full w-full items-center justify-center"
      >
        {
          {
            number: <ValueChart variant="loading" />,
            pie: <PieChart variant="loading" />,
            table: (
              <DataTable
                variant="loading"
                columns={columns}
                collapse={collapse}
              />
            ),
            chart: (
              <CartesianChart
                variant="loading"
                compactYAxis={compactYAxis}
                hideXAxisLabels={hideXAxisLabels}
              />
            ),
          }[skeleton]
        }
        <div
          aria-hidden="true"
          className="bg-surface/80 pointer-events-none absolute inset-0 flex items-center justify-center backdrop-blur-xs"
        >
          <Spinner size="sm" />
        </div>
      </div>
    );
  }

  const shouldRenderHint = showHintImmediately || showHint;
  const isTight = layout === "tight";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={spinnerLabel}
      className="text-muted-foreground flex h-full min-h-0 w-full flex-col overflow-hidden"
    >
      <div
        className={clsx(
          "m-auto w-full",
          isTight ? "max-w-[12rem] px-3 py-2" : "max-w-sm px-4 py-4",
        )}
      >
        <div className={loadingStackVariants({ layout })}>
          {!isTight ? (
            <p className="text-foreground text-left text-sm font-bold">
              Running query
            </p>
          ) : null}
          <QueryProgressBar progress={progress} layout={layout} />
          {isTight ? null : (
            <p
              className={clsx(
                loadingHintVariants({ layout }),
                shouldRenderHint && "animate-in fade-in-0 duration-300",
              )}
            >
              {shouldRenderHint ? (
                hintText
              ) : (
                <span aria-hidden="true">&nbsp;</span>
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;
// Match the rendered cell padding and header height when fitting collapsed rows.
const TABLE_ROW_HEIGHT = 33;
const TABLE_HEADER_HEIGHT = 45;

type DataTableProps = {
  columns: {
    id: string;
    label: string;
    align?: "left" | "right";
    sort?: "asc" | "desc";
    onSort?: () => void;
  }[];
  rows: {
    id: string;
    emphasis?: "normal" | "subtotal" | "total";
    cells: {
      columnId: string;
      value: string | number;
      title?: string;
      prefix?: string;
      detail?: string;
      truncateAt?: number;
      indent?: number;
    }[];
  }[];
  /** Collapsed is the initial fallback; measured height determines how many rows fit. */
  collapse?: { collapsed: number; expanded: number };
};

function DataTableContent({
  columns,
  rows,
  collapse,
  loading = false,
}: DataTableProps & { loading?: boolean }) {
  const [isExpanded, setExpanded] = useState(false);
  const { containerRef, rowCount } = useFitRowCount({
    rowHeightPx: TABLE_ROW_HEIGHT,
    reservedPx: TABLE_HEADER_HEIGHT,
    min: 1,
    fallback: collapse?.collapsed ?? rows.length,
  });
  const expandedCount = collapse
    ? Math.min(rows.length, Math.max(1, collapse.expanded))
    : rows.length;
  const collapsedCount = collapse
    ? Math.min(rowCount, expandedCount)
    : rows.length;
  const visibleRows = rows.slice(
    0,
    isExpanded ? expandedCount : collapsedCount,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={containerRef}
        className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden"
      >
        {/* Keep the vertical fade off the horizontal scrollbar. */}
        <div className="scroll-fade-b h-full w-max min-w-full overflow-x-hidden overflow-y-auto">
          <table className="divide-border animate-in animate-out min-w-full divide-y">
            <thead className="bg-surface sticky top-0 z-10">
              <tr>
                {columns.map((column) => {
                  const label = (
                    <>
                      {column.label}
                      {column.sort && (
                        <span className="ml-1">
                          {column.sort === "desc" ? "▼" : "▲"}
                        </span>
                      )}
                    </>
                  );
                  return (
                    <th
                      key={column.id}
                      scope="col"
                      aria-sort={
                        column.sort ? ARIA_SORT[column.sort] : undefined
                      }
                      className={clsx(
                        "text-primary py-3.5 pr-3 pl-4 text-xs font-bold whitespace-nowrap sm:pl-0",
                        column.align === "right" ? "text-right" : "text-left",
                      )}
                    >
                      {column.onSort ? (
                        <button type="button" onClick={column.onSort}>
                          {label}
                        </button>
                      ) : (
                        label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-accent divide-y">
              {visibleRows.map((row) => (
                <tr
                  key={row.id}
                  className={clsx(
                    row.emphasis === "subtotal" && "bg-muted/30 font-bold",
                    row.emphasis === "total" && "bg-muted/50 font-bold",
                  )}
                >
                  {columns.map((column) => {
                    const cell = row.cells.find(
                      (cell) => cell.columnId === column.id,
                    );
                    if (!cell) return <td key={column.id} />;
                    const isDeeplyIndented = (cell.indent ?? 0) >= 2;
                    const text =
                      cell.truncateAt === undefined
                        ? cell.value
                        : truncate(String(cell.value), cell.truncateAt);
                    const content = (
                      <span className="inline-flex items-center gap-2">
                        {cell.prefix && (
                          <span className="text-muted-foreground text-[10px] font-bold tracking-wide uppercase">
                            {cell.prefix}
                          </span>
                        )}
                        <span
                          className={
                            loading
                              ? "bg-muted rounded text-transparent motion-safe:animate-pulse"
                              : undefined
                          }
                        >
                          {text}
                        </span>
                      </span>
                    );
                    return (
                      <td
                        key={column.id}
                        title={cell.title}
                        className={clsx(
                          "text-muted-foreground py-2 pr-2 text-xs whitespace-nowrap",
                          column.align === "right"
                            ? "text-right tabular-nums"
                            : "text-left",
                          cell.indent === 1 && "pl-6 sm:pl-6",
                          isDeeplyIndented && "pl-10 sm:pl-10",
                          cell.indent !== 1 &&
                            !isDeeplyIndented &&
                            "pl-3 sm:pl-0",
                        )}
                      >
                        {cell.detail ? (
                          <Tooltip label={cell.detail}>
                            {({ getTriggerProps }) => (
                              <span tabIndex={0} {...getTriggerProps()}>
                                {content}
                              </span>
                            )}
                          </Tooltip>
                        ) : (
                          content
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {collapse && expandedCount > collapsedCount && (
        <div
          className={clsx(
            "mt-2 flex shrink-0 justify-center",
            loading && "invisible",
          )}
        >
          <ExpandToggle
            variant="icon"
            expanded={isExpanded}
            onExpandedChange={setExpanded}
            label={
              rows.length > expandedCount
                ? `Show top ${expandedCount}`
                : "Show all"
            }
            expandedLabel="See less"
          />
        </div>
      )}
    </div>
  );
}
