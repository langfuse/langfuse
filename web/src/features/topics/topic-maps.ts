import { formatDistanceStrict } from "date-fns";
import type { FilterState } from "@langfuse/shared";
import type { TopicFacet, TopicFacetRef } from "@langfuse/shared/topics";
import type { RouterOutputs } from "@/src/utils/api";
import { formatCompactRelativeTime } from "@/src/fns/formatting/formatCompactRelativeTime";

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

const LIVE_MAP_QUERY_PREFIX = "live_";
const SNAPSHOT_MAP_QUERY_PREFIX = "snapshot_";
const LEGACY_LIVE_MAP_QUERY_PREFIX = "rule:";
const LEGACY_SNAPSHOT_MAP_QUERY_PREFIX = "analysis:";

function parseTopicMapQuery(map: string | undefined): TopicMapSelection | null {
  if (!map) return null;
  if (
    map.startsWith(LIVE_MAP_QUERY_PREFIX) &&
    map.length > LIVE_MAP_QUERY_PREFIX.length
  ) {
    return { kind: "rule", id: map.slice(LIVE_MAP_QUERY_PREFIX.length) };
  }
  if (
    map.startsWith(SNAPSHOT_MAP_QUERY_PREFIX) &&
    map.length > SNAPSHOT_MAP_QUERY_PREFIX.length
  ) {
    return {
      kind: "analysis",
      id: map.slice(SNAPSHOT_MAP_QUERY_PREFIX.length),
    };
  }
  if (
    map.startsWith(LEGACY_LIVE_MAP_QUERY_PREFIX) &&
    map.length > LEGACY_LIVE_MAP_QUERY_PREFIX.length
  ) {
    return { kind: "rule", id: map.slice(LEGACY_LIVE_MAP_QUERY_PREFIX.length) };
  }
  if (
    map.startsWith(LEGACY_SNAPSHOT_MAP_QUERY_PREFIX) &&
    map.length > LEGACY_SNAPSHOT_MAP_QUERY_PREFIX.length
  ) {
    return {
      kind: "analysis",
      id: map.slice(LEGACY_SNAPSHOT_MAP_QUERY_PREFIX.length),
    };
  }
  return null;
}

/** Reads `?map=live_<id>` or `?map=snapshot_<executionId>` (plus legacy `rule:<id>` / `analysis:<executionId>`); unknown IDs fall back to the first rule, or first snapshot if no rules remain. */
export function resolveTopicMapSelection(
  overview: TopicMapsOverview | undefined,
  map: string | undefined,
): TopicMapSelection | null {
  if (!overview) return null;
  const parsed = parseTopicMapQuery(map);
  if (
    parsed?.kind === "analysis" &&
    overview.analyses.some((item) => item.id === parsed.id)
  )
    return parsed;
  const rule =
    (parsed?.kind === "rule" &&
      overview.rules.find((item) => item.id === parsed.id)) ||
    overview.rules[0];
  if (rule) return { kind: "rule", id: rule.id };
  const analysis = overview.analyses[0];
  return analysis ? { kind: "analysis", id: analysis.id } : null;
}

export function topicMapQuery(selection: TopicMapSelection) {
  return {
    map: `${selection.kind === "rule" ? LIVE_MAP_QUERY_PREFIX : SNAPSHOT_MAP_QUERY_PREFIX}${selection.id}`,
  };
}

/**
 * Removes stale `map` and `executionId` params after deleting a map or
 * snapshot; returns `null` when the current URL does not reference it.
 */
export function nextQueryAfterTopicMapDelete(
  query: Record<string, string | string[] | undefined>,
  target: Pick<TopicDeleteTarget, "kind" | "id">,
): Record<string, string | string[] | undefined> | null {
  const parsedMap =
    typeof query.map === "string" ? parseTopicMapQuery(query.map) : null;
  const clearMap =
    parsedMap?.kind === target.kind && parsedMap.id === target.id;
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

/** "Clusters processed 2h ago" or "Clusters processed 27d ago" for a rule map. */
export function topicRuleFreshness(
  rule: Pick<TopicRuleMap, "enabled" | "lastRefitAt">,
  now: number,
) {
  if (rule.enabled === false) return "Paused · map frozen";
  if (!rule.lastRefitAt) return "First clustering pending";
  return `Clusters processed ${formatCompactRelativeTime(new Date(rule.lastRefitAt), now)}`;
}

const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const clockFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

/**
 * The hover text behind a rule map's freshness: when its traces were last
 * clustered, and the time of day its nightly refit runs.
 */
export function topicRuleFreshnessDetail(
  rule: Pick<TopicRuleMap, "enabled" | "lastRefitAt" | "dailyRefitAt">,
  now: number,
) {
  const lines: string[] = [];
  if (rule.lastRefitAt) {
    const at = new Date(rule.lastRefitAt);
    const ago = formatDistanceStrict(at, now, {
      addSuffix: true,
      roundingMethod: "floor",
    });
    lines.push(`Traces were clustered ${ago} (${dateTimeFormat.format(at)}).`);
  }
  if (rule.enabled !== false)
    lines.push(
      `Clusters are processed at about ${clockFormat.format(new Date(rule.dailyRefitAt))} every day.`,
    );
  return lines.join("\n");
}

/** "in about 5 hours": the next nightly refit, one day after the latest slot. */
export function topicNextRefitLabel(dailyRefitAt: string, now: number) {
  let at = Date.parse(dailyRefitAt);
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
