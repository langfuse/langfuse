import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { traceTranscriptFilterDefinition } from "../../features/evals/traceTranscriptFilters";
import { conditionFromFilter } from "../../query-ast/filterStateCodec";
import type {
  TopicEmbeddingConfig,
  TopicFacetRef,
  TopicTimeRange,
} from "../../topics";
import type { FilterState } from "../../types";
import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  cityHash64,
  concat,
  count,
  countIf,
  groupArraySortedIf,
  literal,
  sha256Hex,
  toUnixTimestamp64Milli,
  tuple,
} from "../query-ast/extensions";
import {
  excludeInternalEvalEnvironments,
  getTopicSummaryCounts,
  TRACE_START_SLACK_MS,
} from "../topics/clickhouse";
import {
  lowerEventsFieldCondition,
  lowerEventsPredicate,
} from "./events-predicate";
import { scopedToEvents } from "./events-selects";

/** Match the stored trace name, never the events table's root-name fallback. */
const matchesRule = scopedToEvents((eb, filter: FilterState) =>
  eb.and(
    filter.flatMap((item) => {
      const field = traceTranscriptFilterDefinition.columns.find(
        (column) =>
          column.id === item.column ||
          column.name === item.column ||
          column.aliases?.includes(item.column),
      );
      if (!field) throw new InvalidRequestError("Unsupported trace filter.");
      if (field.id === "traceName") {
        return lowerEventsFieldCondition(
          eb,
          { kind: "string", value: (row) => row.ref("e.trace_name") },
          conditionFromFilter(item),
        );
      }
      const condition =
        field.id === "tags" &&
        (item.type === "stringOptions" || item.type === "arrayOptions")
          ? conditionFromFilter({
              ...item,
              column: "traceTags",
              type: "arrayOptions",
            })
          : conditionFromFilter({ ...item, column: field.id });
      return [lowerEventsPredicate(eb, condition)];
    }),
  ),
);

// Trace dispatch compares the high 53 bits of this domain-separated SHA-256
// digest to rate * 2^53. The first excluded bucket, padded with zero bits,
// gives the exact same strict cutoff in lexicographic digest order.
const sampled = scopedToEvents((eb, rate: number) => {
  if (rate === 1) return literal(true);
  const firstExcluded = BigInt(Math.ceil(rate * 2 ** 53)) * 2n ** 11n;
  const cutoff = firstExcluded.toString(16).padStart(16, "0").toUpperCase();
  return eb(
    sha256Hex(
      concat(eb.val("langfuse:evaluation-sampling:v1\0"), eb.ref("e.trace_id")),
    ),
    "<",
    cutoff,
  );
});

/** One row per trace, with the first matching observation as the test anchor. */
export async function selectTopicTracePreview({
  projectId,
  window,
  filter,
  sampling = 1,
  sampleLimit,
  facets = [],
  embeddingConfig,
}: {
  projectId: string;
  window: TopicTimeRange;
  filter: FilterState;
  sampling?: number;
  sampleLimit?: number;
  facets?: TopicFacetRef[];
  embeddingConfig?: Required<TopicEmbeddingConfig>;
}) {
  const duration = window.to.getTime() - window.from.getTime();
  if (!(duration > 0 && duration <= 14 * 86_400_000)) {
    throw new InvalidRequestError("Invalid Topics preview window.");
  }
  if (
    !(sampling > 0 && sampling <= 1) ||
    (sampleLimit !== undefined &&
      (!Number.isInteger(sampleLimit) || sampleLimit < 1 || sampleLimit > 5))
  ) {
    throw new InvalidRequestError("Invalid Topics preview sampling.");
  }
  const db = getClickhouseKysely();
  const observations = db
    .selectFrom("events as e")
    .where("e.start_time", ">=", window.from)
    .where("e.start_time", "<", window.to)
    .where("e.trace_id", "!=", literal(""))
    .$call(excludeInternalEvalEnvironments((eb) => eb.ref("e.environment")))
    .$if(filter.length > 0, (qb) => qb.where((eb) => matchesRule(eb, filter)))
    .select("e.trace_id");
  const traces = observations
    .groupBy("e.trace_id")
    .select((eb) => sampled(eb, sampling).as("selected"))
    .select((eb) =>
      toUnixTimestamp64Milli(eb.fn.min("e.start_time")).as("startMs"),
    );
  const query = db
    .selectFrom(traces.as("t"))
    .select((eb) => [
      count().as("matched"),
      countIf(eb.ref("t.selected")).as("sampled"),
    ])
    .$if(sampleLimit !== undefined, (qb) =>
      qb.select((eb) =>
        groupArraySortedIf(
          sampleLimit!,
          tuple(
            cityHash64(eb.ref("t.trace_id")),
            eb.ref("t.trace_id"),
            eb.ref("t.startMs"),
          ),
          eb.ref("t.selected"),
        ).as("examples"),
      ),
    );

  // Reuse snapshot compatibility and latest-result checks. Only the scoped
  // subquery crosses this boundary, never an array of matching trace IDs.
  const summaryCounts = () => {
    if (facets.length === 0) return [];
    if (!embeddingConfig) {
      throw new InvalidRequestError("Missing Topics embedding settings.");
    }
    // IN deduplicates matching IDs; coverage needs no per-trace aggregation.
    const { sql, params } = compileClickhouseQuery(
      observations.where((eb) => sampled(eb, sampling)),
      projectId,
      "preview",
    );
    // Summaries are keyed by trace start, not the first in-window match.
    return getTopicSummaryCounts(
      projectId,
      facets,
      embeddingConfig,
      {
        from: new Date(window.from.getTime() - TRACE_START_SLACK_MS),
        to: window.to,
      },
      { traces: { query: sql, params } },
    );
  };
  const [counts, [row]] = await Promise.all([
    summaryCounts(),
    queryClickhouseAst(query, {
      projectId,
      preferredClickhouseService: "EventsReadOnly",
      tags: { route: "topics-trace-preview" },
      clickhouseSettings: {
        max_threads: 2,
        max_execution_time: 30,
        timeout_overflow_mode: "throw",
      },
    }),
  ]);
  return {
    matchedTraceCount: Number(row?.matched ?? 0),
    sampledTraceCount: Number(row?.sampled ?? 0),
    traces: (row?.examples ?? []).map(([, traceId, startMs]) => ({
      traceId,
      startTime: new Date(Number(startMs)),
    })),
    coverage: counts.map(({ facetId, facetVersion, count }) => ({
      facetId,
      version: facetVersion,
      summarizedCount: count,
    })),
  };
}
