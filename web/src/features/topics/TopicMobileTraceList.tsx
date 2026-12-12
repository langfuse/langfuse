import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "@langfuse/icons";
import {
  PaginationBar,
  type PaginationBarState,
} from "@/src/components/design-system/PaginationBar/PaginationBar";
import { formatCompactRelativeTime } from "@/src/utils/dates";
import { cn } from "@/src/utils/tailwind";
import { type TopicTracesResult } from "./facet-topics";
import { TopicSummaryBadge } from "./TopicSummaryBadge";
import {
  type CategoryBadgeColor,
  resolveTopicDisplaySummary,
  resolveTopicRowBadge,
} from "./topic-status-badges";
import { TopicTraceLoadMore } from "./TopicTraceLoadMore";
import { TopicsErrorMessage } from "./TopicsErrorMessage";

/** @knipignore Storybook selects the last trace on the first page. */
export const PAGE_SIZE = 20;

type TopicMobileTraceListProps = {
  children: ReactNode;
  filterKey: string;
  traces: TopicTracesResult;
  labelColors?: ReadonlyMap<string, CategoryBadgeColor>;
  selectedTraceId: string | null;
  onOpenTrace: (traceId: string) => void;
};

export function TopicMobileTraceList({
  children,
  filterKey,
  traces,
  labelColors,
  selectedTraceId,
  onOpenTrace,
}: TopicMobileTraceListProps) {
  const { rows } = traces;
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const selectedRowIndex = rows.findIndex(
    (row) => row.traceId === selectedTraceId,
  );
  const [pageRequest, setPageRequest] = useState(() => ({
    filterKey,
    selectedTraceId,
    pageSize: PAGE_SIZE,
    pageIndex: Math.max(0, Math.floor(selectedRowIndex / PAGE_SIZE)),
    // Manual paging stays put until the selection or filters change again.
    manual: false,
    // Index where this selection was shown. Null until the row is in the list,
    // so a later load can open its page once. Refetches after that do not.
    revealedIndex: selectedRowIndex >= 0 ? selectedRowIndex : null,
  }));
  const selectionChanged =
    pageRequest.filterKey !== filterKey ||
    pageRequest.selectedTraceId !== selectedTraceId;
  const targetPage =
    selectedRowIndex >= 0
      ? Math.floor(selectedRowIndex / pageRequest.pageSize)
      : null;
  if (selectionChanged) {
    setPageRequest({
      filterKey,
      selectedTraceId,
      pageSize: pageRequest.pageSize,
      pageIndex: targetPage ?? 0,
      manual: false,
      revealedIndex: selectedRowIndex >= 0 ? selectedRowIndex : null,
    });
  } else if (
    !pageRequest.manual &&
    pageRequest.revealedIndex === null &&
    targetPage !== null &&
    targetPage !== pageRequest.pageIndex
  ) {
    // The row arrived after the selection. Open its page once.
    setPageRequest({
      ...pageRequest,
      pageIndex: targetPage,
      revealedIndex: selectedRowIndex,
    });
  } else if (
    !pageRequest.manual &&
    pageRequest.revealedIndex === null &&
    targetPage !== null
  ) {
    setPageRequest({ ...pageRequest, revealedIndex: selectedRowIndex });
  } else if (
    !pageRequest.manual &&
    pageRequest.revealedIndex === 0 &&
    targetPage !== null &&
    targetPage !== pageRequest.pageIndex &&
    selectedRowIndex >= pageRequest.pageSize
  ) {
    // A trace pinned at the top settles onto its own later page once.
    setPageRequest({
      ...pageRequest,
      pageIndex: targetPage,
      revealedIndex: selectedRowIndex,
    });
  }
  const { pageSize } = pageRequest;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageIndex = Math.min(pageRequest.pageIndex, pageCount - 1);
  const pageRows = rows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
  const selectedOnPage = pageRows.some(
    (row) => row.traceId === selectedTraceId,
  );
  // Scroll when the selection, page, or the row's first appearance changes.
  // A refresh that only shifts the row's index does not scroll again.
  useEffect(() => {
    if (!selectedOnPage) return;
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedTraceId, filterKey, pageIndex, selectedOnPage]);
  function changePage(pagination: PaginationBarState) {
    // Reaching the last loaded page fetches the next server page.
    if (pagination.pageIndex >= pageCount - 1) traces.loadMore();
    setPageRequest({
      filterKey,
      selectedTraceId,
      manual: true,
      revealedIndex: pageRequest.revealedIndex,
      ...pagination,
    });
    scrollRef.current?.scrollTo({ top: 0 });
  }

  return (
    <div className="ph-no-capture flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {children}
        <ul className="divide-y">
          {pageRows.map((row) => {
            const badge = resolveTopicRowBadge({
              outcome: row.outcome,
              labels: row.labels,
              labelColors,
            });
            const summary = resolveTopicDisplaySummary({
              summary: row.summary,
              outcome: row.outcome,
              labels: row.labels,
            });
            const topicLabel =
              row.topicName ??
              (row.outcome === "outlier" ? "Unassigned" : null);
            return (
              <li key={row.traceId}>
                <button
                  ref={
                    row.traceId === selectedTraceId ? selectedRef : undefined
                  }
                  type="button"
                  aria-label={`Open trace ${row.traceId}`}
                  aria-current={
                    row.traceId === selectedTraceId ? "true" : undefined
                  }
                  onClick={() => onOpenTrace(row.traceId)}
                  className={cn(
                    "hover:bg-accent focus-visible:ring-ring flex w-full flex-col gap-2 p-4 text-left text-sm focus-visible:ring-2 focus-visible:ring-inset",
                    row.traceId === selectedTraceId && "bg-accent",
                  )}
                >
                  <span className="text-muted-foreground flex w-full min-w-0 items-start justify-between gap-3 text-xs">
                    <span className="[overflow-wrap:anywhere]">
                      {topicLabel ?? ""}
                    </span>
                    <time className="shrink-0" dateTime={row.unitStartTime}>
                      {formatCompactRelativeTime(new Date(row.unitStartTime))}
                    </time>
                  </span>
                  {badge && (
                    <span className="flex max-w-full min-w-0 items-center">
                      <TopicSummaryBadge badge={badge} shouldWrap />
                    </span>
                  )}
                  {summary && (
                    <span className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                      {summary}
                    </span>
                  )}
                  <span className="text-muted-foreground flex w-full min-w-0 items-center justify-between gap-2 text-xs">
                    <span className="truncate font-mono" title={row.traceId}>
                      {row.traceId}
                    </span>
                    <span className="text-link flex shrink-0 items-center gap-1">
                      Open trace{" "}
                      <ChevronRight size="base" color="inherit" aria-hidden />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {rows.length === 0 && traces.isLoading && (
          <p className="text-muted-foreground p-4 text-sm">Loading traces…</p>
        )}
        {rows.length === 0 && !traces.isLoading && (
          <>
            {traces.error ? (
              <div className="p-4">
                <TopicsErrorMessage message={traces.error} />
              </div>
            ) : (
              <p className="text-muted-foreground p-4 text-sm">
                No matches. Adjust or clear your filters.
              </p>
            )}
            {traces.hasMore && <TopicTraceLoadMore traces={traces} />}
          </>
        )}
      </div>
      {rows.length > 0 && (
        <nav aria-label="Trace pagination" className="shrink-0">
          <PaginationBar
            mode="offset"
            totalCount={rows.length + (traces.hasMore ? pageSize : 0)}
            state={{ pageIndex, pageSize }}
            onChange={changePage}
          />
        </nav>
      )}
    </div>
  );
}
