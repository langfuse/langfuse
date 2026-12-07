import { TIME_RANGES, type TimeRange } from "@/src/utils/date-range-utils";
import { type Facet } from "../facet-topics";

type TopicRunKind = "nightly" | "online";

export type TopicRun = {
  id: string;
  startedAt: Date;
  kind: TopicRunKind;
  /** Traces the run left without a topic. */
  unassignedCount: number;
};

type TopicRunHistoryTopic = {
  id: string;
  name: string;
  description: string;
  /** Traces per run ID; a run without an entry had no such topic. */
  counts: Readonly<Record<string, number>>;
  /** The topic it split off from, when it first appeared as a split. */
  splitFrom?: string;
};

/** Clustering runs oldest first, and each topic's volume in them. */
export type TopicRunHistory = {
  runs: readonly TopicRun[];
  topics: readonly TopicRunHistoryTopic[];
};

export type TopicDiffStatus =
  | "new"
  | "split"
  | "growing"
  | "shrinking"
  | "steady";
export type TopicDiffFilter = "all" | "new" | "growing" | "shrinking";
export type TopicDiffSort =
  | "volume"
  | "new_first"
  | "growth_desc"
  | "growth_asc";

export type TopicRunVolume = { run: TopicRun; count: number };

export type TopicDiff = {
  topicId: string;
  count: number;
  baselineCount: number;
  delta: number;
  /** Relative change; null when the baseline had no traces. */
  deltaRatio: number | null;
  status: TopicDiffStatus;
  splitFrom?: string;
  volume: TopicRunVolume[];
};

/** A results view's diff: per-topic changes, the change filter, and the run controls. */
export type TopicResultsDiff = {
  topics: ReadonlyMap<string, TopicDiff>;
  /** Topics outside this set are dimmed; null while no change filter is on. */
  matching: ReadonlySet<string> | null;
  activeRunId: string;
  baselineRun: TopicRun;
  sort: TopicDiffSort;
  onSelectRun: (runId: string) => void;
};

export type DisappearedTopic = {
  topicId: string;
  name: string;
  baselineCount: number;
  lastSeen: TopicRun;
  /** The first run without it. */
  disappearedAt: TopicRun;
};

/** Changes below 10% read as steady, so small run-to-run noise gets no badge. */
const STEADY_RATIO = 0.1;

/** The latest run at or before `at`, else the oldest run; null without runs. */
export function runAt(runs: readonly TopicRun[], at: Date): TopicRun | null {
  return (
    runs.findLast((run) => run.startedAt.getTime() <= at.getTime()) ??
    runs[0] ??
    null
  );
}

/** When the comparison starts: a preset counts back from the active run, a custom range starts at its `from`. */
function compareStart(compareTo: TimeRange, active: TopicRun) {
  if ("from" in compareTo) return compareTo.from.getTime();
  const minutes =
    TIME_RANGES[compareTo.range as keyof typeof TIME_RANGES]?.minutes ?? 0;
  return active.startedAt.getTime() - minutes * 60_000;
}

/**
 * The latest run at or before the comparison's start. When no run is that old,
 * the oldest earlier run stands in, so a young map still compares to something.
 */
export function resolveBaselineRun(
  runs: readonly TopicRun[],
  activeRunId: string,
  compareTo: TimeRange,
): TopicRun | null {
  const active = runs.find((run) => run.id === activeRunId);
  if (!active) return null;
  const earlier = runs.filter(
    (run) => run.startedAt.getTime() < active.startedAt.getTime(),
  );
  const target = compareStart(compareTo, active);
  const atOrBefore = earlier.filter((run) => run.startedAt.getTime() <= target);
  return atOrBefore.at(-1) ?? earlier[0] ?? null;
}

export function diffTopicRuns(
  history: TopicRunHistory,
  runs: readonly TopicRun[],
  activeRunId: string,
  baselineRunId: string,
): { topics: TopicDiff[]; disappeared: DisappearedTopic[] } {
  const activeIndex = runs.findIndex((run) => run.id === activeRunId);
  const baselineIndex = runs.findIndex((run) => run.id === baselineRunId);
  const topics: TopicDiff[] = [];
  const disappeared: DisappearedTopic[] = [];
  for (const topic of history.topics) {
    const count = topic.counts[activeRunId] ?? 0;
    const baselineCount = topic.counts[baselineRunId] ?? 0;
    if (count > 0) {
      topics.push({
        topicId: topic.id,
        count,
        baselineCount,
        delta: count - baselineCount,
        deltaRatio:
          baselineCount > 0 ? (count - baselineCount) / baselineCount : null,
        status: diffStatus(count, baselineCount, topic.splitFrom),
        ...(baselineCount === 0 && topic.splitFrom
          ? { splitFrom: topic.splitFrom }
          : {}),
        volume: runs.map((run) => ({ run, count: topic.counts[run.id] ?? 0 })),
      });
      continue;
    }
    if (baselineCount === 0 || baselineIndex < 0 || activeIndex < 0) continue;
    // The last run between the baseline and now that still had the topic.
    let lastSeenIndex = baselineIndex;
    for (let index = baselineIndex + 1; index < activeIndex; index++) {
      if ((topic.counts[runs[index].id] ?? 0) > 0) lastSeenIndex = index;
    }
    disappeared.push({
      topicId: topic.id,
      name: topic.name,
      baselineCount,
      lastSeen: runs[lastSeenIndex],
      disappearedAt: runs[lastSeenIndex + 1],
    });
  }
  return { topics, disappeared };
}

function diffStatus(
  count: number,
  baselineCount: number,
  splitFrom: string | undefined,
): TopicDiffStatus {
  if (baselineCount === 0) return splitFrom ? "split" : "new";
  const ratio = (count - baselineCount) / baselineCount;
  if (ratio >= STEADY_RATIO) return "growing";
  if (ratio <= -STEADY_RATIO) return "shrinking";
  return "steady";
}

/** Split topics count as new: neither existed at the baseline. */
export function matchesDiffFilter(diff: TopicDiff, filter: TopicDiffFilter) {
  if (filter === "all") return true;
  if (filter === "new") return diff.status === "new" || diff.status === "split";
  return diff.status === filter;
}

function sortTopicDiffs(
  diffs: readonly TopicDiff[],
  sort: TopicDiffSort,
): TopicDiff[] {
  const isNew = (diff: TopicDiff) => diff.deltaRatio === null;
  return diffs.toSorted((a, b) => {
    if (sort === "new_first" && isNew(a) !== isNew(b)) return isNew(a) ? -1 : 1;
    if (sort === "growth_desc" || sort === "growth_asc") {
      // New topics have no ratio; they rank as the fastest growth.
      const ratio = (diff: TopicDiff) => diff.deltaRatio ?? Infinity;
      const order =
        sort === "growth_desc" ? ratio(b) - ratio(a) : ratio(a) - ratio(b);
      if (order !== 0 && !Number.isNaN(order)) return order;
    }
    return b.count - a.count;
  });
}

/** Items in the diff's sort order; items without a diff (e.g. Unassigned) go last. */
export function orderByDiff<T extends { id: string }>(
  items: readonly T[],
  diffs: ReadonlyMap<string, TopicDiff>,
  sort: TopicDiffSort,
): T[] {
  const order = new Map(
    sortTopicDiffs([...diffs.values()], sort).map((diff, index) => [
      diff.topicId,
      index,
    ]),
  );
  const rank = (item: T) => order.get(item.id) ?? Infinity;
  return items.toSorted((a, b) => rank(a) - rank(b));
}

/** The compact badge text, e.g. `New`, `Split`, `+176%` or `-65%`. */
export function topicDiffLabel(diff: TopicDiff) {
  if (diff.status === "new") return "New";
  if (diff.status === "split") return "Split";
  const percent = Math.round((diff.deltaRatio ?? 0) * 100);
  return `${percent > 0 ? "+" : ""}${percent}%`;
}

/** The facet as a run saw it. Topics keep the history's order, so their colors hold while scrubbing. */
export function facetAtRun(
  facet: Facet,
  history: TopicRunHistory,
  run: TopicRun,
): Facet {
  const topics = history.topics
    .map((topic) => ({
      id: topic.id,
      versionId: `${topic.id}@${run.id}`,
      runId: run.id,
      name: topic.name,
      description: topic.description,
      count: topic.counts[run.id] ?? 0,
    }))
    .filter((topic) => topic.count > 0);
  const assigned = topics.reduce((sum, topic) => sum + topic.count, 0);
  return {
    ...facet,
    topics,
    counts: {
      ...facet.counts,
      assigned,
      outlier: run.unassignedCount,
      total: assigned + run.unassignedCount,
    },
  };
}

/** `Nov 30` for a nightly run; online runs add their time, as a day can have several. */
export function runDateLabel(run: TopicRun) {
  const day = run.startedAt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  if (run.kind === "nightly") return day;
  const time = run.startedAt.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${day}, ${time}`;
}
