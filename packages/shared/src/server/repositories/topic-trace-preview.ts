import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { traceTranscriptFilterDefinition } from "../../features/evals/traceTranscriptFilters";
import {
  TOPICS_PREVIEW_MAX_DAYS,
  TOPICS_PREVIEW_MAX_EXAMPLES,
  type TopicEmbeddingConfig,
  type TopicFacetRef,
  type TopicTimeRange,
} from "../../topics";
import { parseTimeWindow, type TimeWindow } from "../../query-ast/timeWindow";
import type { FilterState } from "../../types";
import { compileClickhouseQuery } from "../query-ast/compile";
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
  TRACE_START_SLACK_MS,
  topicTraceHashSample,
} from "../topics/clickhouse";
import {
  BOUNDED_READ_CLICKHOUSE_SETTINGS,
  boundedReadOptions,
  isClickHouseReadLimitError,
} from "./clickhouse";
import { eventsMatchingFilterQuery } from "./events-filter";
import { scopedToEvents } from "./events-selects";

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

/** {@link PreviewInput} with its window checked. */
type CheckedPreviewInput = Omit<PreviewInput, "window"> & {
  window: TimeWindow;
};

/** `input` with its window parsed; throws `InvalidRequestError` on a bad window or sampling. */
function checkPreviewInput(input: PreviewInput): CheckedPreviewInput {
  const { sampling = 1, sampleLimit } = input;
  const window = parseTimeWindow(input.window, {
    maxSpanMs: TOPICS_PREVIEW_MAX_DAYS * 86_400_000,
  });
  if (
    !(sampling > 0 && sampling <= 1) ||
    (sampleLimit !== undefined &&
      (!Number.isInteger(sampleLimit) ||
        sampleLimit < 1 ||
        sampleLimit > TOPICS_PREVIEW_MAX_EXAMPLES))
  ) {
    throw new InvalidRequestError("Invalid Topics preview sampling.");
  }
  return { ...input, window };
}

async function estimateCounts(input: CheckedPreviewInput) {
  // uniqCombined uses 64-bit hashes for String IDs and stays bounded in memory.
  const query = eventsMatchingFilterQuery({
    window: input.window,
    filter: input.filter,
    filterDefinition: traceTranscriptFilterDefinition,
  })
    .where("e.trace_id", "!=", literal(""))
    .select((eb) => uniqCombined(eb.ref("e.trace_id")).as("matched"));
  const [row] = await queryClickhouseAst(
    query,
    boundedReadOptions(input.projectId, "topics-trace-preview"),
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
  input: CheckedPreviewInput,
  prefilter?: Parameters<
    ReturnType<typeof eventsMatchingFilterQuery>["where"]
  >[0],
) {
  return eventsMatchingFilterQuery({
    window: input.window,
    filter: input.filter,
    filterDefinition: traceTranscriptFilterDefinition,
  })
    .where("e.trace_id", "!=", literal(""))
    .$if(prefilter !== undefined, (qb) => qb.where(prefilter!))
    .where((eb) => sampled(eb, input.sampling ?? 1));
}

async function examples(input: CheckedPreviewInput, sampledCount: number) {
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
    ...boundedReadOptions(input.projectId, "topics-trace-preview-examples"),
    // The estimate sets an expected size, not a bound on actual cardinality.
    clickhouseSettings: {
      ...BOUNDED_READ_CLICKHOUSE_SETTINGS,
      max_rows_to_group_by: "4096",
    },
  });
  return rows.map(({ trace_id, startMs }) => ({
    traceId: trace_id,
    startTime: new Date(Number(startMs)),
  }));
}

async function summaryCoverage(
  input: CheckedPreviewInput,
  sampledCount: number,
) {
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
    clickhouseSettings: BOUNDED_READ_CLICKHOUSE_SETTINGS,
  });
  return counts.map(({ facetId, facetVersion, count }) => ({
    facetId,
    version: facetVersion,
    summarizedCount: count,
  }));
}

/** Counts and coverage are estimates; examples and coverage use the live sampling predicate. */
export async function selectTopicTracePreview(rawInput: PreviewInput) {
  const input = checkPreviewInput(rawInput);
  try {
    const counts = await estimateCounts(input);
    const [traces, coverage] = await Promise.all([
      examples(input, counts.sampledTraceCount),
      summaryCoverage(input, counts.sampledTraceCount),
    ]);
    return { ...counts, traces, coverage };
  } catch (error) {
    if (isClickHouseReadLimitError(error)) {
      throw new InvalidRequestError(
        "Topics preview exceeded query limits. Narrow the time window or add filters.",
      );
    }
    throw error;
  }
}
