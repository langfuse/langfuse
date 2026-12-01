import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { FilterState } from "@langfuse/shared";
import type { TopicFacet, TopicFacetRef } from "@langfuse/shared/topics";
import type { RouterOutputs } from "@/src/utils/api";
import { formatCompactRelativeTime } from "@/src/utils/dates";

export type TopicMapsOverview = RouterOutputs["topics"]["maps"];
export type TopicRuleMap = TopicMapsOverview["rules"][number];
export type TopicAnalysisMap = TopicMapsOverview["analyses"][number];

/** A rule's live map, or one analysis's snapshot. */
export type TopicMapSelection =
  | { kind: "rule"; id: string }
  | { kind: "analysis"; id: string };

export type TopicDeleteTarget =
  | { kind: "rule"; id: string; name: string }
  | { kind: "analysis"; id: string; name: string };

/** Reads `?map=rule:<id>` or `?map=analysis:<executionId>`; unknown IDs fall back to the first rule, or first snapshot if no rules remain. */
export function resolveTopicMapSelection(
  overview: TopicMapsOverview | undefined,
  map: string | undefined,
): TopicMapSelection | null {
  if (!overview) return null;
  const [kind, id] = map?.split(":", 2) ?? [];
  if (kind === "analysis" && overview.analyses.some((item) => item.id === id))
    return { kind: "analysis", id: id! };
  const rule =
    (kind === "rule" && overview.rules.find((item) => item.id === id)) ||
    overview.rules[0];
  if (rule) return { kind: "rule", id: rule.id };
  const analysis = overview.analyses[0];
  return analysis ? { kind: "analysis", id: analysis.id } : null;
}

export function topicMapQuery(selection: TopicMapSelection) {
  return { map: `${selection.kind}:${selection.id}` };
}

const RUN_SCOPED_TOPIC_PROCEDURES = new Set(["map", "mapMatches"]);

/**
 * Skips queries tied to the deleted map or keyed by an immutable `runId`
 * (`topics.map`, `topics.mapMatches`), which cannot change on another map and
 * would otherwise 404 before React switches selection away from the deleted run.
 */
function shouldInvalidateTopicQueryAfterDelete(
  queryKey: readonly unknown[],
  deletedId: string,
): boolean {
  const path = queryKey[0];
  if (
    Array.isArray(path) &&
    path[0] === "topics" &&
    typeof path[1] === "string" &&
    RUN_SCOPED_TOPIC_PROCEDURES.has(path[1])
  ) {
    return false;
  }
  return !JSON.stringify(queryKey).includes(deletedId);
}

/**
 * Cancels and invalidates the same subset of Topics queries after a delete so
 * skipped `runId`-scoped fetches (`topics.map`, `topics.mapMatches`) for a
 * still-selected map are never aborted without being restarted.
 */
export async function refreshTopicQueriesAfterDelete(
  queryClient: Pick<QueryClient, "cancelQueries" | "invalidateQueries">,
  topicsRootKey: QueryKey,
  deletedId: string,
): Promise<void> {
  const predicate = (query: { queryKey: QueryKey }) =>
    shouldInvalidateTopicQueryAfterDelete(query.queryKey, deletedId);
  await queryClient.cancelQueries({ queryKey: topicsRootKey, predicate });
  await queryClient.invalidateQueries({ queryKey: topicsRootKey, predicate });
}

/**
 * Removes stale `map` and `executionId` params after deleting a map or
 * snapshot; returns `null` when the current URL does not reference it.
 */
export function nextQueryAfterTopicMapDelete(
  query: Record<string, string | string[] | undefined>,
  target: Pick<TopicDeleteTarget, "kind" | "id">,
): Record<string, string | string[] | undefined> | null {
  const clearMap = query.map === topicMapQuery(target).map;
  const clearExecution =
    target.kind === "analysis" && query.executionId === target.id;
  if (!clearMap && !clearExecution) return null;
  const nextQuery = { ...query };
  if (clearMap) delete nextQuery.map;
  if (clearExecution) delete nextQuery.executionId;
  return nextQuery;
}

function filterValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/** A filter as `column`, `operator` and `value`, e.g. `type`, `=`, `GENERATION`. */
export function topicFilterParts(filter: FilterState) {
  return filter.map((item) => {
    const column =
      "key" in item && item.key ? `${item.column}.${item.key}` : item.column;
    const operator =
      item.operator === "any of" &&
      Array.isArray(item.value) &&
      item.value.length === 1
        ? "="
        : item.operator;
    const value = "value" in item ? filterValue(item.value) : "";
    return { column, operator, value };
  });
}

/** How many filters, e.g. "1 filter" or "No filter". */
export function filterCountLabel(filter: FilterState) {
  if (filter.length === 0) return "No filter";
  return `${filter.length} ${filter.length === 1 ? "filter" : "filters"}`;
}

/** "Updated 2h ago" or "Updated 27d ago" for a rule map. */
export function topicRuleFreshness(
  rule: Pick<TopicRuleMap, "enabled" | "lastRefitAt">,
  now: number,
) {
  if (rule.enabled === false) return "Paused · map frozen";
  if (!rule.lastRefitAt) return "First clustering pending";
  return `Updated ${formatCompactRelativeTime(new Date(rule.lastRefitAt), now)}`;
}

/**
 * "in about 5 hours": nightly refits recur daily at about the same time, so the
 * next one is estimated as the last refit plus whole days.
 */
export function topicNextRefitLabel(lastRefitAt: string, now: number) {
  let at = Date.parse(lastRefitAt);
  while (at <= now) at += 86_400_000;
  const hours = Math.round((at - now) / 3_600_000);
  if (hours < 1) return "in under an hour";
  return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** The selected facets at their current prompt versions. */
export function latestFacetRefs(
  facets: TopicFacet[],
  ids: string[],
): TopicFacetRef[] {
  return facets.flatMap((facet) => {
    const version = facet.versions[0]?.version;
    return ids.includes(facet.id) && version
      ? [{ facetId: facet.id, version }]
      : [];
  });
}

/** A window of whole days ending at `now`. */
export function dayWindow(days: number, now: number) {
  return { from: new Date(now - days * 86_400_000), to: new Date(now) };
}

export function samplingLabel(sampling: number) {
  return `${Math.round(sampling * 1000) / 10}%`;
}

const dayFormat = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
});

/** A calendar day, e.g. "Nov 3". */
export function topicDayLabel(date: Date | string) {
  return dayFormat.format(new Date(date));
}

/** A fixed analysis window, e.g. "21 Oct – 28 Oct". */
export function topicWindowLabel(range: { from: Date; to: Date }) {
  return `${dayFormat.format(range.from)} – ${dayFormat.format(new Date(range.to.getTime() - 1))}`;
}
