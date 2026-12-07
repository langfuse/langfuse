import type { Expression, SqlBool } from "kysely";
import { type FilterState } from "../../types";
import {
  isTopicFilter,
  TOPICS_MAX_TIME_RANGE_MS,
  type TopicTimeRange,
} from "../../topics";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { getClickhouseKysely } from "../query-ast/dialect";
import {
  limitBy,
  literal,
  typedValue,
  withoutDedup,
} from "../query-ast/extensions";
import { scopedToEvents } from "../repositories/events-selects";
import {
  currentTopicTraceIdsCondition,
  TRACE_START_SLACK_MS,
  timeRangeParams,
} from "./clickhouse";
import { getPublishedTopicMaps, listTopicFacets } from "./postgres";

// Topic filters follow the table window like score filters; longer or open windows are rejected.
// Summaries start at a trace's first observation, so the lookup's lower bound gets the trace slack.
function topicTimeRange(filter: FilterState) {
  const bounds = filter.flatMap((condition) =>
    condition.type === "datetime" &&
    (condition.column === "startTime" || condition.column === "Start Time")
      ? [condition]
      : [],
  );
  // The events query ANDs every bound, so the tightest ones define the window.
  const times = (prefix: string) =>
    bounds
      .filter((condition) => condition.operator.startsWith(prefix))
      .map((condition) => condition.value.getTime());
  const lowers = times(">");
  const uppers = times("<");
  const to = (uppers.length > 0 ? Math.min(...uppers) : Date.now()) + 1;
  const from = lowers.length > 0 ? Math.max(...lowers) : undefined;
  if (from !== undefined && from >= to) return null;
  if (from === undefined || to - from > TOPICS_MAX_TIME_RANGE_MS)
    throw new InvalidRequestError(
      "Topic filters cover at most 93 days. Pick a shorter time range.",
    );
  return { from: new Date(from - TRACE_START_SLACK_MS), to: new Date(to) };
}

/**
 * One topic filter resolved against its facet's current published maps:
 * - `matchNothing`: no trace can match (an unknown facet or topic under
 *   `any of`, or date filters that cannot overlap);
 * - `membership`: traces whose current topic in `facetId` is (or, `negated`,
 *   is not) one of `topicIds`, looked up over `timeRange`.
 * A filter that matches every trace resolves to nothing.
 */
export type TopicFilterResolution =
  | { kind: "matchNothing" }
  | {
      kind: "membership";
      facetId: string;
      topicIds: string[];
      publishedRunIds: string[];
      timeRange: TopicTimeRange;
      negated: boolean;
    };

type TopicMembership = Extract<TopicFilterResolution, { kind: "membership" }>;

/**
 * Resolves the topic filters of `filter`, in order. Filter values are stable
 * topic ids, falling back to topic names for legacy URLs and saved views.
 *
 * Errors: `InvalidRequestError` when the start-time window of `filter` is
 * open or longer than 93 days.
 */
export async function resolveTopicFilters(
  projectId: string,
  filter: FilterState,
): Promise<TopicFilterResolution[]> {
  const topicFilters = filter.filter(isTopicFilter);
  if (topicFilters.length === 0) return [];

  const timeRange = topicTimeRange(filter);
  // Non-overlapping date filters match no trace, so skip the lookup.
  if (!timeRange)
    return topicFilters.flatMap((topicFilter) =>
      topicFilter.operator === "none of"
        ? []
        : [{ kind: "matchNothing" as const }],
    );

  const facets = (await listTopicFacets(projectId)).filter((facet) =>
    topicFilters.some((topicFilter) => topicFilter.key === facet.name),
  );
  const { runIds, maps } = await getPublishedTopicMaps(
    projectId,
    facets.map((facet) => facet.id),
  );
  return topicFilters.flatMap((topicFilter): TopicFilterResolution[] => {
    const facet = facets.find((item) => item.name === topicFilter.key);
    const facetTopics = maps
      .filter((map) => map.facetId === facet?.id)
      .flatMap((map) => map.topics);
    const idSet = new Set(facetTopics.map((topic) => topic.topicId));
    // Prefer exact stable topic ID matches; fall back to topic names for legacy links or bare-name queries.
    const topicIds = [
      ...new Set(
        topicFilter.value.flatMap((value) =>
          idSet.has(value)
            ? [value]
            : facetTopics
                .filter((topic) => topic.name === value)
                .map((topic) => topic.topicId),
        ),
      ),
    ];
    const negated = topicFilter.operator === "none of";
    if (!facet || topicIds.length === 0)
      return negated ? [] : [{ kind: "matchNothing" }];
    return [
      {
        kind: "membership",
        facetId: facet.id,
        topicIds,
        publishedRunIds: runIds,
        timeRange,
        negated,
      },
    ];
  });
}

/**
 * Topic filters as raw ClickHouse conditions on the events query, for the
 * string-built reads.
 */
export async function topicFilterConditions(
  projectId: string,
  filter: FilterState,
) {
  const resolved = await resolveTopicFilters(projectId, filter);
  return resolved.map((topic, index) =>
    topic.kind === "matchNothing"
      ? { query: "0 = 1", params: {} as Record<string, unknown> }
      : currentTopicTraceIdsCondition(`topicFilter${index}`, {
          projectId,
          ...topic,
        }),
  );
}

/**
 * A resolved topic filter as a condition on the events query: `0 = 1` for
 * `matchNothing`, else `e.trace_id [NOT] IN (…)` over the traces whose
 * current topic in the facet is one of the topic ids. Membership is resolved
 * inside the same query instead of shipping trace ids.
 */
export const lowerTopicFilter = scopedToEvents(
  (eb, topic: TopicFilterResolution): Expression<SqlBool> =>
    topic.kind === "matchNothing"
      ? eb(literal<number>(0), "=", literal<number>(1))
      : eb(
          "e.trace_id",
          topic.negated ? "not in" : "in",
          currentTopicTraceIds(topic),
        ),
);

// A trace's current topic per map is its newest assignment from each rule's
// published run; the read keeps the traces whose current topic is one of
// `topicIds`.
function currentTopicTraceIds({
  facetId,
  topicIds,
  publishedRunIds,
  timeRange,
}: TopicMembership) {
  const db = getClickhouseKysely();
  const { from, to } = timeRangeParams(timeRange);
  const unitFrom = typedValue<Date>(from, "DateTime64(3)");
  const unitTo = typedValue<Date>(to, "DateTime64(3)");
  const runs = typedValue<string>([...publishedRunIds], "Array(String)");
  const topics = typedValue<string>([...topicIds], "Array(String)");
  // Only traces that ever had one of the topics can currently have it;
  // deduping just those keeps memory proportional to the match instead of
  // every assigned trace in the window.
  const candidateTraceIds = db
    .selectFrom("topic_assignments as tc")
    .$call(
      withoutDedup(
        ["topic_assignments"],
        "IN membership: any stored version of an assignment answers it",
      ),
    )
    .select("tc.trace_id")
    .where("tc.unit_start_time", ">=", unitFrom)
    .where("tc.unit_start_time", "<", unitTo)
    .where("tc.facet_id", "=", facetId)
    .where("tc.trace_id", "!=", literal(""))
    .where((eb) => eb("tc.clustering_run_id", "in", eb.parens(runs)))
    .where((eb) => eb("tc.topic_stable_id", "in", eb.parens(topics)));
  const currentAssignments = db
    .selectFrom("topic_assignments as ta")
    .$call(
      withoutDedup(
        ["topic_assignments"],
        "LIMIT 1 BY facet, run and trace over the newest version keeps one assignment",
      ),
    )
    .select([
      "ta.trace_id",
      "ta.facet_id",
      "ta.facet_version",
      "ta.unit_start_time",
      "ta.summary_processed_at",
      "ta.topic_stable_id",
      "ta.topic_id",
      "ta.clustering_run_id",
    ])
    .where("ta.unit_start_time", ">=", unitFrom)
    .where("ta.unit_start_time", "<", unitTo)
    .where("ta.facet_id", "=", facetId)
    .where("ta.trace_id", "!=", literal(""))
    .where("ta.trace_id", "in", candidateTraceIds)
    .where((eb) => eb("ta.clustering_run_id", "in", eb.parens(runs)))
    .orderBy("ta.facet_version", "desc")
    .orderBy("ta.created_at", "desc")
    .orderBy("ta.origin", "desc")
    .$call(
      limitBy({
        count: 1,
        columns: (eb) => [
          eb.ref("ta.facet_id"),
          eb.ref("ta.clustering_run_id"),
          eb.ref("ta.trace_id"),
        ],
      }),
    );
  return db
    .selectFrom(currentAssignments.as("current"))
    .select("current.trace_id")
    .where((eb) => eb("current.topic_stable_id", "in", eb.parens(topics)));
}
