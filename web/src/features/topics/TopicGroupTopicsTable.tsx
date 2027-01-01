import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "@langfuse/icons";
import { cn } from "@/src/utils/tailwind";
import { type TopicDisplay } from "./prepare-topic-display";

/** The outer cells sit 16px from the list's edges, in line with its header. */
const HEAD =
  "bg-surface text-muted-foreground sticky top-0 z-1 h-9 border-b px-3 text-left align-middle font-bold whitespace-nowrap first:pl-4 last:pr-4";
const CELL = "border-b px-3 py-2 align-middle first:pl-4 last:pr-4";

/** The topic takes the width the other columns leave; a narrow list drops the group. */
const COLUMN_WIDTH = {
  fill: "",
  group: "hidden w-56 @3xl:table-cell",
  count: "w-20 @md:w-24 @3xl:w-28",
};

type TopicRow = { topic: TopicDisplay; groupName: string };
type SortColumn = "topic" | "group" | "traces";
type TopicTableSort<Column extends string> = {
  column: Column;
  descending: boolean;
};

/** Ascending order per column. */
const ORDER: Record<SortColumn, (a: TopicRow, b: TopicRow) => number> = {
  topic: (a, b) => a.topic.name.localeCompare(b.topic.name),
  group: (a, b) => a.groupName.localeCompare(b.groupName),
  traces: (a, b) => a.topic.count - b.topic.count,
};

const DEFAULT_SORT: TopicTableSort<SortColumn> = {
  column: "traces",
  descending: true,
};

/** Ties list the larger topic first. */
function sortRows(rows: TopicRow[], sort: TopicTableSort<SortColumn>) {
  const direction = sort.descending ? -1 : 1;
  return rows.toSorted(
    (a, b) =>
      direction * ORDER[sort.column](a, b) || b.topic.count - a.topic.count,
  );
}

const SORT_ARROW = {
  none: ArrowUpDown,
  ascending: ArrowUp,
  descending: ArrowDown,
};

/** A header that sorts its column; text starts A to Z, a number largest first and right-aligned. */
function SortHeader<Column extends string>({
  column,
  label,
  kind,
  width,
  sort,
  onSort,
}: {
  column: Column;
  label: string;
  kind: "text" | "number";
  width: keyof typeof COLUMN_WIDTH;
  sort: TopicTableSort<Column>;
  onSort: (sort: TopicTableSort<Column>) => void;
}) {
  const sorted = sort.column === column;
  const sortedOrder = sort.descending ? "descending" : "ascending";
  const order = sorted ? sortedOrder : "none";
  const Arrow = SORT_ARROW[order];
  return (
    <th aria-sort={order} className={cn(HEAD, COLUMN_WIDTH[width])}>
      <button
        type="button"
        onClick={() =>
          onSort({
            column,
            descending: sorted ? !sort.descending : kind === "number",
          })
        }
        className={cn(
          "hover:text-foreground focus-visible:ring-ring group/sort flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm font-bold outline-none focus-visible:ring-2",
          kind === "number" && "ml-auto",
        )}
      >
        <span className="truncate leading-normal" title={label}>
          {label}
        </span>
        <span
          aria-hidden
          className={cn(
            "flex shrink-0",
            !sorted &&
              "opacity-40 transition-opacity group-hover/sort:opacity-70",
          )}
        >
          <Arrow size="sm" />
        </span>
      </button>
    </th>
  );
}

/** The topics of one group, or of every group with each topic's group named. */
export function TopicGroupTopicsTable({
  label,
  topics,
  groupOf,
  showGroup,
  selectedTopicId,
  onSelectTopic,
}: {
  /** Names the table for assistive technology. */
  label: string;
  topics: TopicDisplay[];
  groupOf: (topicId: string) => { name: string } | undefined;
  /** A list across groups names each topic's group in its own column. */
  showGroup: boolean;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
}) {
  const [picked, setSort] = useState(DEFAULT_SORT);
  // A sort by group has no header to show it once the group column is gone.
  const sort = showGroup || picked.column !== "group" ? picked : DEFAULT_SORT;
  const rows = sortRows(
    topics.map((topic) => ({
      topic,
      groupName: groupOf(topic.id)?.name ?? "",
    })),
    sort,
  );
  return (
    <div className="@container min-h-0 flex-1 overflow-auto overscroll-contain">
      <table
        aria-label={label}
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
      >
        <thead>
          <tr>
            <SortHeader
              column="topic"
              label="Topic"
              kind="text"
              width="fill"
              sort={sort}
              onSort={setSort}
            />
            {showGroup && (
              <SortHeader
                column="group"
                label="Group"
                kind="text"
                width="group"
                sort={sort}
                onSort={setSort}
              />
            )}
            <SortHeader
              column="traces"
              label="Traces"
              kind="number"
              width="count"
              sort={sort}
              onSort={setSort}
            />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ topic, groupName }) => (
            <tr
              key={topic.id}
              data-topic-peek-source
              data-state={topic.id === selectedTopicId ? "selected" : undefined}
              onClick={() => onSelectTopic(topic.id)}
              className="hover:bg-accent data-[state=selected]:bg-muted cursor-pointer transition-colors"
            >
              <td className={CELL}>
                <button
                  type="button"
                  aria-pressed={topic.id === selectedTopicId}
                  className="focus-visible:ring-ring flex min-h-7 max-w-full min-w-0 items-start gap-2 rounded-xs py-1 text-left focus-visible:ring-2 focus-visible:outline-hidden"
                >
                  <span
                    aria-hidden
                    className="mt-1.25 size-2.5 shrink-0 rounded-xs"
                    style={{ backgroundColor: topic.color }}
                  />
                  {/* A narrow list wraps long names to two lines. */}
                  <span
                    className="line-clamp-2 min-w-0 leading-5"
                    title={topic.name}
                  >
                    {topic.name}
                  </span>
                </button>
              </td>
              {showGroup && (
                <td
                  className={cn(
                    CELL,
                    "text-muted-foreground hidden @3xl:table-cell",
                  )}
                >
                  <span className="block truncate" title={groupName}>
                    {groupName}
                  </span>
                </td>
              )}
              <td
                className={cn(
                  CELL,
                  "text-right font-mono text-xs whitespace-nowrap tabular-nums",
                )}
              >
                {topic.count.toLocaleString()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
