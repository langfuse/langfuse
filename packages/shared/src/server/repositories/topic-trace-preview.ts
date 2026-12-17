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
  concat,
  literal,
  sha256Hex,
  toUnixTimestamp64Milli,
  uniqCombined,
  uniqCombinedIf,
  xxHash32,
} from "../query-ast/extensions";
import {
  excludeInternalEvalEnvironments,
  getTopicSummaryCounts,
  TRACE_START_SLACK_MS,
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

// Limit the scan even for counts alone. Coverage also builds exact sets and
// resolves the latest summary per trace; never report a partial result.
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
}

/** Observations in the window that meet every rule condition on their own, as dispatch matches them. */
export function matchingObservations(
  { window, filter }: Pick<PreviewInput, "window" | "filter">,
  unit: "e.trace_id" | "e.session_id",
) {
  return getClickhouseKysely()
    .selectFrom("events as e")
    .where("e.start_time", ">=", window.from)
    .where("e.start_time", "<", window.to)
    .where(unit, "!=", literal(""))
    .$call(excludeInternalEvalEnvironments((eb) => eb.ref("e.environment")))
    .$if(filter.length > 0, (qb) => qb.where((eb) => matchesRule(eb, filter)));
}

export function previewOptions(projectId: string, route: string) {
  return {
    projectId,
    preferredClickhouseService: "EventsReadOnly" as const,
    tags: { route },
    clickhouseSettings: previewSettings,
    clickhouseConfigs: { request_timeout: 45_000 },
  };
}

async function estimateCounts(input: PreviewInput) {
  const { sampling = 1 } = input;
  // uniqCombined uses 64-bit hashes for String IDs. Neither aggregate stores
  // one entry per matching trace at high cardinality.
  const query = matchingObservations(input, "e.trace_id")
    .select((eb) => uniqCombined(eb.ref("e.trace_id")).as("matched"))
    .$if(sampling < 1, (qb) =>
      qb.select((eb) =>
        uniqCombinedIf(eb.ref("e.trace_id"), sampled(eb, sampling)).as(
          "sampled",
        ),
      ),
    );
  const [row] = await queryClickhouseAst(
    query,
    previewOptions(input.projectId, "topics-trace-preview"),
  );
  const matchedTraceCount = Number(row?.matched ?? 0);
  return {
    matchedTraceCount,
    sampledTraceCount: Number(row?.sampled ?? matchedTraceCount),
  };
}

function sampledObservations(input: PreviewInput) {
  return matchingObservations(input, "e.trace_id")
    .where((eb) => sampled(eb, input.sampling ?? 1))
    .select("e.trace_id");
}

async function examples(input: PreviewInput, sampledCount: number) {
  if (!input.sampleLimit || !sampledCount) return [];
  // Only group the stable hash prefix, not the whole cohort. Reduce repeated
  // observations before sorting so a single long trace cannot exhaust the sort.
  const target = 256;
  const query = sampledObservations(input)
    .$if(sampledCount > target, (qb) =>
      qb.where((eb) =>
        eb(
          xxHash32(eb.ref("e.trace_id")),
          "<",
          Math.ceil((2 ** 32 * target) / sampledCount),
        ),
      ),
    )
    .groupBy("e.trace_id")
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

async function summaryCoverage(input: PreviewInput) {
  const { projectId, facets = [], embeddingConfig, window } = input;
  if (facets.length === 0) return [];
  if (!embeddingConfig) {
    throw new InvalidRequestError("Missing Topics embedding settings.");
  }
  // IN deduplicates matching IDs. Summary timestamps follow trace start,
  // not the first in-window match.
  const { sql, params } = compileClickhouseQuery(
    sampledObservations(input),
    projectId,
    "preview",
  );
  const counts = await getTopicSummaryCounts(
    projectId,
    facets,
    embeddingConfig,
    {
      from: new Date(window.from.getTime() - TRACE_START_SLACK_MS),
      to: window.to,
    },
    { traces: { query: sql, params }, clickhouseSettings: previewSettings },
  );
  return counts.map(({ facetId, facetVersion, count }) => ({
    facetId,
    version: facetVersion,
    summarizedCount: count,
  }));
}

export function isPreviewLimit(error: unknown) {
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

/** Only the preview totals are estimates; examples and coverage use the live sampling predicate. */
export async function selectTopicTracePreview(input: PreviewInput) {
  assertPreviewInput(input);
  try {
    const counts = await estimateCounts(input);
    const [traces, coverage] = await Promise.all([
      examples(input, counts.sampledTraceCount),
      summaryCoverage(input),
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
