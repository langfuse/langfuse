import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { traceTranscriptFilterDefinition } from "../../features/evals/traceTranscriptFilters";
import { conditionFromFilter } from "../../query-ast/filterStateCodec";
import {
  TOPICS_PREVIEW_MAX_DAYS,
  TOPICS_PREVIEW_MAX_EXAMPLES,
  type TopicEmbeddingConfig,
  type TopicFacetRef,
  type TopicTimeRange,
} from "../../topics";
import type { FilterState } from "../../types";
import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  cast,
  cityHash64,
  concat,
  literal,
  sha256Hex,
  toUnixTimestamp64Milli,
  uniqCombined,
  xxHash32,
} from "../query-ast/extensions";
import {
  estimateTopicSummaryCounts,
  excludeInternalEvalEnvironments,
  TRACE_START_SLACK_MS,
  topicTraceHashSample,
} from "../topics/clickhouse";
import { ClickHouseResourceError } from "./clickhouse";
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

type PreviewInput = {
  projectId: string;
  window: TopicTimeRange;
  filter: FilterState;
  sampling?: number;
  sampleLimit?: number;
  facets?: TopicFacetRef[];
  embeddingConfig?: Required<TopicEmbeddingConfig>;
};

// Limit the scan even for counts alone; never report a partial result.
const previewSettings = {
  max_threads: 2,
  max_execution_time: 30,
  timeout_overflow_mode: "throw",
  max_rows_to_read: String(100_000_000),
  read_overflow_mode: "throw",
  max_memory_usage: String(512 * 1024 ** 2),
  max_bytes_in_set: String(128 * 1024 ** 2),
  set_overflow_mode: "throw",
  max_rows_to_group_by: String(1_000_000),
  group_by_overflow_mode: "throw",
  max_rows_to_sort: String(1_000_000),
  sort_overflow_mode: "throw",
} as const;

function assertPreviewInput({
  window,
  sampling = 1,
  sampleLimit,
}: PreviewInput) {
  const duration = window.to.getTime() - window.from.getTime();
  if (!(duration > 0 && duration <= TOPICS_PREVIEW_MAX_DAYS * 86_400_000)) {
    throw new InvalidRequestError("Invalid Topics preview window.");
  }
  if (
    !(sampling > 0 && sampling <= 1) ||
    (sampleLimit !== undefined &&
      (!Number.isInteger(sampleLimit) ||
        sampleLimit < 1 ||
        sampleLimit > TOPICS_PREVIEW_MAX_EXAMPLES))
  ) {
    throw new InvalidRequestError("Invalid Topics preview sampling.");
  }
}

function matchingObservations({ window, filter }: PreviewInput) {
  return getClickhouseKysely()
    .selectFrom("events as e")
    .where("e.start_time", ">=", window.from)
    .where("e.start_time", "<", window.to)
    .where("e.trace_id", "!=", literal(""))
    .$call(excludeInternalEvalEnvironments((eb) => eb.ref("e.environment")))
    .$if(filter.length > 0, (qb) => qb.where((eb) => matchesRule(eb, filter)));
}

function previewOptions(projectId: string, route: string) {
  return {
    projectId,
    preferredClickhouseService: "EventsReadOnly" as const,
    tags: { route },
    clickhouseSettings: previewSettings,
    clickhouseConfigs: { request_timeout: 45_000 },
  };
}

async function estimateCounts(input: PreviewInput) {
  // uniqCombined uses 64-bit hashes for String IDs and stays bounded in memory.
  const query = matchingObservations(input).select((eb) =>
    uniqCombined(eb.ref("e.trace_id")).as("matched"),
  );
  const [row] = await queryClickhouseAst(
    query,
    previewOptions(input.projectId, "topics-trace-preview"),
  );
  const matchedTraceCount = Number(row?.matched ?? 0);
  // SHA-256 sampling is uniform, so scaling avoids hashing every observation.
  return {
    matchedTraceCount,
    sampledTraceCount: Math.round(matchedTraceCount * (input.sampling ?? 1)),
  };
}

/** Apply `prefilter` first: ClickHouse evaluates AND lazily, so SHA-256 runs only on its survivors. */
function sampledObservations(
  input: PreviewInput,
  prefilter?: Parameters<ReturnType<typeof matchingObservations>["where"]>[0],
) {
  return matchingObservations(input)
    .$if(prefilter !== undefined, (qb) => qb.where(prefilter!))
    .where((eb) => sampled(eb, input.sampling ?? 1));
}

async function examples(input: PreviewInput, sampledCount: number) {
  if (!input.sampleLimit || !sampledCount) return [];
  // Only group the stable hash prefix, not the whole cohort. Reduce repeated
  // observations before sorting so a single long trace cannot exhaust the sort.
  const target = 256;
  const query = sampledObservations(
    input,
    sampledCount > target
      ? (eb) =>
          eb(
            xxHash32(eb.ref("e.trace_id")),
            "<",
            Math.ceil((2 ** 32 * target) / sampledCount),
          )
      : undefined,
  )
    .groupBy("e.trace_id")
    .select("e.trace_id")
    .select((eb) =>
      toUnixTimestamp64Milli(eb.fn.min("e.start_time")).as("startMs"),
    )
    .orderBy((eb) => xxHash32(eb.ref("e.trace_id")))
    .orderBy("e.trace_id")
    .limit(input.sampleLimit);
  const rows = await queryClickhouseAst(query, {
    ...previewOptions(input.projectId, "topics-trace-preview-examples"),
    // The estimate sets an expected size, not a bound on actual cardinality.
    clickhouseSettings: { ...previewSettings, max_rows_to_group_by: "4096" },
  });
  return rows.map(({ trace_id, startMs }) => ({
    traceId: trace_id,
    startTime: new Date(Number(startMs)),
  }));
}

async function summaryCoverage(input: PreviewInput, sampledCount: number) {
  const { projectId, facets = [], embeddingConfig, window } = input;
  if (facets.length === 0) return [];
  if (!embeddingConfig) {
    throw new InvalidRequestError("Missing Topics embedding settings.");
  }
  // Same bound as the estimate's sample, so SHA-256 runs only on sampled traces.
  const { bound } = topicTraceHashSample(sampledCount);
  const { sql, params } = compileClickhouseQuery(
    sampledObservations(
      input,
      bound
        ? (eb) =>
            eb(
              cityHash64(eb.ref("e.trace_id")),
              "<",
              cast<number>(eb.val(bound), "UInt64"),
            )
        : undefined,
    ).select("e.trace_id as id"),
    projectId,
    "preview",
  );
  // Summary timestamps follow trace start, not the first in-window match.
  const counts = await estimateTopicSummaryCounts({
    projectId,
    facets,
    embeddingConfig,
    timeRange: {
      from: new Date(window.from.getTime() - TRACE_START_SLACK_MS),
      to: window.to,
    },
    cohort: { query: sql, params, size: sampledCount },
    clickhouseSettings: previewSettings,
  });
  return counts.map(({ facetId, facetVersion, count }) => ({
    facetId,
    version: facetVersion,
    summarizedCount: count,
  }));
}

function isPreviewLimit(error: unknown) {
  return (
    (error instanceof Error &&
      "type" in error &&
      [
        "TOO_MANY_ROWS",
        "TOO_MANY_BYTES",
        "TOO_MANY_ROWS_OR_BYTES",
        "SET_SIZE_LIMIT_EXCEEDED",
      ].includes(String(error.type))) ||
    ClickHouseResourceError.is(error)
  );
}

/** Counts and coverage are estimates; examples and coverage use the live sampling predicate. */
export async function selectTopicTracePreview(input: PreviewInput) {
  assertPreviewInput(input);
  try {
    const counts = await estimateCounts(input);
    const [traces, coverage] = await Promise.all([
      examples(input, counts.sampledTraceCount),
      summaryCoverage(input, counts.sampledTraceCount),
    ]);
    return { ...counts, traces, coverage };
  } catch (error) {
    if (isPreviewLimit(error)) {
      throw new InvalidRequestError(
        "Topics preview exceeded query limits. Narrow the time window or add filters.",
      );
    }
    throw error;
  }
}
