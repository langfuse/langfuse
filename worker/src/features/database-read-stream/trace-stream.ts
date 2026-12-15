import {
  FilterCondition,
  matchesUiColumnMapping,
  type ScoreDataTypeType,
  TracingSearchType,
  tracesTableCols,
} from "@langfuse/shared";
import {
  getDistinctScoreNames,
  getLatencyAndTotalCostForObservationsByTraces,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouseStream,
  logger,
  tracesTableUiColumnDefinitions,
  parseClickhouseUTCDateTimeFormat,
  shouldSkipScoresDedup,
} from "@langfuse/shared/src/server";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  FilterList,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  createFilterFromFilterState,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  clickhouseSearchCondition,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  scoreBooleansAggregation,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  StringFilter,
} from "@langfuse/shared/src/server/queries/clickhouse-sql";
import { Readable } from "stream";
import { env } from "../../env";
import {
  getChunkWithFlattenedScores,
  isTraceTimestampFilter,
  prepareScoresForOutput,
} from "./getDatabaseReadStream";
import { fetchCommentsForExport } from "./fetchCommentsForExport";

const BATCH_SIZE = 1000; // Fetch comments and latency in batches for efficiency

// Same bound as TRACE_TO_OBSERVATIONS_INTERVAL: an observation starts at most
// one hour before its trace's timestamp.
const TRACE_TO_OBSERVATIONS_LOOKBACK_MS = 60 * 60 * 1000;

const toDate = (timestamp: Date | string): Date =>
  timestamp instanceof Date
    ? timestamp
    : parseClickhouseUTCDateTimeFormat(timestamp);

export const getTraceStream = async (props: {
  projectId: string;
  cutoffCreatedAt: Date;
  filter: FilterCondition[] | null;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  rowLimit?: number;
}): Promise<Readable> => {
  const {
    projectId,
    cutoffCreatedAt,
    filter = [],
    searchQuery,
    searchType,
    rowLimit = env.BATCH_EXPORT_ROW_LIMIT,
  } = props;

  const clickhouseConfigs = {
    request_timeout: 180_000,
    clickhouse_settings: {
      join_algorithm: "partial_merge" as const,
      // Increase HTTP timeouts to prevent Code 209 errors during slow blob storage uploads
      // See: https://github.com/ClickHouse/ClickHouse/issues/64731
      http_send_timeout: 300,
      http_receive_timeout: 300,
    },
  };

  // Filter out observation-level filters since we don't join the observations table
  // This prevents batch export failures when observation-level filters are present
  const traceOnlyFilters = (filter ?? []).filter((f) => {
    const columnDef = tracesTableUiColumnDefinitions.find((col) =>
      matchesUiColumnMapping(col, f.column),
    );
    // Keep the filter if it's not an observation-level filter
    return columnDef?.clickhouseTableName !== "observations";
  });

  // Get distinct score names for empty columns
  const distinctScoreNames = await getDistinctScoreNames({
    projectId,
    cutoffCreatedAt,
    filter: traceOnlyFilters,
    isTimestampFilter: isTraceTimestampFilter,
    clickhouseConfigs,
    preferredClickhouseService: "ReadOnly",
  });

  const emptyScoreColumns = distinctScoreNames.reduce(
    (acc, name) => ({ ...acc, [name]: null }),
    {} as Record<string, null>,
  );

  // Build filters for traces
  const tracesFilter = new FilterList([]);

  tracesFilter.push(
    ...createFilterFromFilterState(
      [
        ...traceOnlyFilters,
        {
          column: "timestamp",
          operator: "<" as const,
          value: cutoffCreatedAt,
          type: "datetime" as const,
        },
      ],
      tracesTableUiColumnDefinitions,
      tracesTableCols,
    ),
  );

  const appliedTracesFilter = tracesFilter.apply();

  const scoresFilter = new FilterList([
    new StringFilter({
      clickhouseTable: "scores",
      field: "project_id",
      operator: "=",
      value: projectId,
    }),
  ]);

  const appliedScoresFilter = scoresFilter.apply();

  const search = clickhouseSearchCondition({
    query: searchQuery,
    searchType,
    tablePrefix: "t",
  });

  const query = `
    WITH scores_agg AS (
      SELECT
        project_id,
        trace_id,
        -- For numeric scores, use tuples of (name, avg_value, data_type, string_value)
        groupArrayIf(
          tuple(name, avg_value, data_type, string_value),
          data_type IN ('NUMERIC', 'BOOLEAN')
        ) AS scores_avg,
        -- concat encoding for hasAny filter compatibility
        groupArrayIf(
          concat(name, ':', string_value),
          data_type IN ('CATEGORICAL', 'TEXT') AND notEmpty(string_value)
        ) AS score_categories,
        -- tuple encoding for accurate output parsing (names may contain colons)
        groupArrayIf(
          tuple(name, string_value, data_type),
          data_type IN ('CATEGORICAL', 'TEXT') AND notEmpty(string_value)
        ) AS score_categories_tuples,
        -- boolean score existence entries for booleanObject filters (has())
        ${scoreBooleansAggregation()} AS score_booleans
      FROM (
        SELECT
          project_id,
          trace_id,
          name,
          data_type,
          string_value,
          avg(value) as avg_value
        FROM scores ${shouldSkipScoresDedup(projectId) ? "" : "FINAL"}
        WHERE ${appliedScoresFilter.query}
        GROUP BY
          project_id,
          trace_id,
          name,
          data_type,
          string_value,
          execution_trace_id
      ) tmp
      GROUP BY project_id, trace_id
    )
      SELECT
        t.id as id,
        t.project_id as project_id,
        t.timestamp as timestamp,
        t.name as name,
        t.user_id as user_id,
        t.session_id as session_id,
        t.release as release,
        t.version as version,
        t.environment as environment,
        t.tags as tags,
        t.bookmarked as bookmarked,
        t.public as public,
        t.input as input,
        t.output as output,
        t.metadata as metadata,
        s.scores_avg as scores_avg,
        s.score_categories as score_categories,
        s.score_categories_tuples as score_categories_tuples
      FROM traces t
        LEFT JOIN scores_agg s ON s.trace_id = t.id AND s.project_id = t.project_id
      WHERE t.project_id = {projectId: String}
        ${appliedTracesFilter.query ? `AND ${appliedTracesFilter.query}` : ""}
        ${search.query}
      LIMIT 1 BY id, project_id
      LIMIT {rowLimit: Int64}
    `;

  const asyncGenerator = queryClickhouseStream<{
    id: string;
    project_id: string;
    timestamp: Date;
    name: string | null;
    user_id: string | null;
    session_id: string | null;
    release: string | null;
    version: string | null;
    environment: string | null;
    tags: string[];
    bookmarked: boolean;
    public: boolean;
    input: unknown;
    output: unknown;
    metadata: unknown;
    scores_avg:
      | {
          name: string;
          avg_value: number;
          data_type: ScoreDataTypeType;
          string_value: string;
        }[]
      | undefined;
    score_categories: string[] | undefined;
    score_categories_tuples: [string, string | null, string][] | undefined;
  }>({
    query,
    params: {
      projectId,
      rowLimit,
      ...appliedTracesFilter.params,
      ...appliedScoresFilter.params,
      ...search.params,
    },
    clickhouseConfigs,
    tags: { projectId },
    preferredClickhouseService: "ReadOnly",
  });

  // Latency comes from the observations, which the streaming query does not
  // join. Look it up once per batch instead, like the comments.
  const fetchLatencyByTrace = async (
    rows: { id: string; timestamp: Date | string }[],
  ): Promise<Map<string, number>> => {
    if (rows.length === 0) {
      return new Map();
    }

    const earliestTimestamp = Math.min(
      ...rows.map((row) => toDate(row.timestamp).getTime()),
    );

    const latencies = await getLatencyAndTotalCostForObservationsByTraces(
      projectId,
      rows.map((row) => row.id),
      new Date(earliestTimestamp - TRACE_TO_OBSERVATIONS_LOOKBACK_MS),
      "ReadOnly",
    );

    return new Map(latencies.map((row) => [row.traceId, row.latency]));
  };

  // Helper function to process a single trace row
  const processTraceRow = (
    bufferedRow: Awaited<ReturnType<typeof asyncGenerator.next>>["value"],
    commentsByTrace: Map<string, any[]>,
    latencyByTrace: Map<string, number>,
  ) => {
    // Process numeric/boolean scores (tuples from ClickHouse)
    const numericScores = (bufferedRow.scores_avg ?? []).map((score: any) => ({
      name: score[0],
      value: score[1],
      dataType: score[2],
      stringValue: score[3],
    }));

    // Process categorical / text scores (tuples from ClickHouse)
    const categoricalScores = (bufferedRow.score_categories_tuples ?? []).map(
      (cat: [string, string | null, string]) => ({
        name: cat[0],
        value: null,
        dataType: cat[2],
        stringValue: cat[1],
      }),
    );

    const outputScores: Record<string, string[] | number[]> =
      prepareScoresForOutput([...numericScores, ...categoricalScores]);

    // Get comments for this trace
    const traceComments = commentsByTrace.get(bufferedRow.id) ?? [];

    return getChunkWithFlattenedScores(
      [
        {
          id: bufferedRow.id,
          timestamp: toDate(bufferedRow.timestamp),
          name: bufferedRow.name ?? "",
          userId: bufferedRow.user_id,
          sessionId: bufferedRow.session_id,
          release: bufferedRow.release,
          version: bufferedRow.version,
          environment: bufferedRow.environment ?? undefined,
          tags: bufferedRow.tags,
          bookmarked: bufferedRow.bookmarked,
          public: bufferedRow.public,
          input: bufferedRow.input,
          output: bufferedRow.output,
          metadata: bufferedRow.metadata,
          // Seconds. Null for a trace without observations; the key stays so
          // that the CSV header does not depend on the first row.
          latency: latencyByTrace.get(bufferedRow.id) ?? null,
          scores: outputScores,
          comments: traceComments,
        },
      ],
      emptyScoreColumns,
    )[0];
  };

  // Convert async generator to Node.js Readable stream
  let recordsProcessed = 0;

  return Readable.from(
    (async function* () {
      let rowBuffer: Awaited<
        ReturnType<typeof asyncGenerator.next>
      >["value"][] = [];
      let traceIds: string[] = [];

      for await (const row of asyncGenerator) {
        rowBuffer.push(row);
        traceIds.push(row.id);

        // Process in batches
        if (rowBuffer.length >= BATCH_SIZE) {
          // Fetch comments and latency for this batch
          const [commentsByTrace, latencyByTrace] = await Promise.all([
            fetchCommentsForExport(projectId, "TRACE", traceIds),
            fetchLatencyByTrace(rowBuffer),
          ]);

          // Process each row in the buffer
          for (const bufferedRow of rowBuffer) {
            recordsProcessed++;
            if (recordsProcessed % 10000 === 0)
              logger.info(
                `Streaming traces for project ${projectId}: processed ${recordsProcessed} rows`,
              );

            yield processTraceRow(bufferedRow, commentsByTrace, latencyByTrace);
          }

          // Reset buffers
          rowBuffer = [];
          traceIds = [];
        }
      }

      // Process remaining rows in buffer
      if (rowBuffer.length > 0) {
        const [commentsByTrace, latencyByTrace] = await Promise.all([
          fetchCommentsForExport(projectId, "TRACE", traceIds),
          fetchLatencyByTrace(rowBuffer),
        ]);

        for (const bufferedRow of rowBuffer) {
          recordsProcessed++;
          if (recordsProcessed % 10000 === 0)
            logger.info(
              `Streaming traces for project ${projectId}: processed ${recordsProcessed} rows`,
            );

          yield processTraceRow(bufferedRow, commentsByTrace, latencyByTrace);
        }
      }
    })(),
  );
};
