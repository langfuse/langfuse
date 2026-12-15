/**
 * Event stream for batch exports.
 * Queries the ClickHouse events table with filters and streams results
 * for efficient batch export processing.
 *
 * The events table is denormalized with trace data already included,
 * so no JOINs are needed for trace-level fields.
 */

import {
  type BatchExportFileFormat,
  FilterCondition,
  normalizeEventsTraceName,
  type ScoreDataTypeType,
  TracingSearchType,
} from "@langfuse/shared";
import {
  getDistinctScoreNames,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- runs the ClickHouse-formatted export file query
  queryClickhouseExecRaw,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouseStream,
  logger,
} from "@langfuse/shared/src/server";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- the query-AST export file query, exported from the legacy builder barrel
  buildEventsBatchExportFormattedQuery,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  buildEventsBlobExportStreamQuery,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  buildEventsStreamQuery,
} from "@langfuse/shared/src/server/queries/clickhouse-sql";
import { Readable } from "stream";
import { env } from "../../env";
import {
  getChunkWithFlattenedScores,
  prepareScoresForOutput,
} from "./getDatabaseReadStream";
import { fetchCommentsForExport } from "./fetchCommentsForExport";
import { BatchExportEventsRow } from "./types";

const BATCH_SIZE = 1000; // Fetch comments in batches for efficiency

type EventsExportStreamProps = {
  projectId: string;
  cutoffCreatedAt: Date;
  filter: FilterCondition[] | null;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  rowLimit?: number;
};

const EVENTS_EXPORT_CLICKHOUSE_CONFIGS = {
  request_timeout: 180_000, // 3 minutes
  clickhouse_settings: {
    join_algorithm: "partial_merge" as const,
    // No join reordering or side swap: the events stay the streamed side of the
    // score joins instead of the build side, where all are sorted and held in memory.
    query_plan_join_swap_table: "false" as const,
    query_plan_optimize_join_order_limit: 1,
    // Increase HTTP timeouts to prevent Code 209 errors during slow blob storage uploads
    // See: https://github.com/ClickHouse/ClickHouse/issues/64731
    http_send_timeout: 300,
    http_receive_timeout: 300,
  },
};

/**
 * The events export read, its input with defaults applied, and the distinct
 * score names it projects.
 */
const buildEventsExportRead = async (props: EventsExportStreamProps) => {
  const {
    projectId,
    cutoffCreatedAt,
    filter = [],
    searchQuery,
    searchType,
    rowLimit = env.BATCH_EXPORT_ROW_LIMIT,
  } = props;

  const input = {
    projectId,
    cutoffCreatedAt,
    filter,
    searchQuery,
    searchType,
    rowLimit,
  };
  const { query, params, startTimeFrom } =
    buildEventsBlobExportStreamQuery(input);

  // Same service as the values read below: a missing name is silently dropped.
  const distinctScoreNames = await getDistinctScoreNames({
    projectId,
    cutoffCreatedAt,
    startTimeFrom,
    clickhouseConfigs: EVENTS_EXPORT_CLICKHOUSE_CONFIGS,
    preferredClickhouseService: "EventsReadOnly",
  });

  return { input, query, params, distinctScoreNames };
};

/**
 * The events export file as bytes, written by ClickHouse: the columns of
 * {@link getEventsStream} without `comments`.
 */
export const getEventsExportFileStream = async (
  props: EventsExportStreamProps & {
    fileFormat: BatchExportFileFormat;
  },
): Promise<Readable> => {
  const { input, distinctScoreNames } = await buildEventsExportRead(props);

  const formatted = buildEventsBatchExportFormattedQuery({
    ...input,
    scoreNames: distinctScoreNames,
    fileFormat: props.fileFormat,
  });

  const { stream } = await queryClickhouseExecRaw({
    query: formatted.query,
    params: formatted.params,
    format: formatted.format,
    clickhouseConfigs: EVENTS_EXPORT_CLICKHOUSE_CONFIGS,
    clickhouseSettings: formatted.clickhouseSettings,
    // One bound parameter per score name: too many for a URL.
    useMultipartParamsAuto: true,
    tags: { projectId: props.projectId },
    preferredClickhouseService: "EventsReadOnly",
  });

  return stream;
};

/**
 * Creates a stream of events from ClickHouse for batch export.
 * Includes comments fetched in batches and flattened scores.
 *
 * @param props - Query parameters including projectId, filters, and limits
 * @returns A Node.js Readable stream of event records
 */
export const getEventsStream = async (
  props: EventsExportStreamProps,
): Promise<Readable> => {
  const { projectId } = props;
  const {
    query,
    params: queryParams,
    distinctScoreNames,
  } = await buildEventsExportRead(props);

  const emptyScoreColumns = distinctScoreNames.reduce(
    (acc, name) => ({ ...acc, [name]: null }),
    {} as Record<string, null>,
  );

  type EventRow = {
    id: string;
    trace_id: string;
    project_id: string;
    start_time: Date;
    end_time: Date | null;
    name: string | null;
    type: string;
    environment: string | null;
    version: string | null;
    user_id: string | null;
    session_id: string | null;
    level: string;
    status_message: string | null;
    prompt_name: string | null;
    prompt_id: string | null;
    prompt_version: number | null;
    model_id: string | null;
    provided_model_name: string | null;
    model_parameters: unknown;
    usage_details: Record<string, number>;
    cost_details: Record<string, number>;
    total_cost: number | null;
    input: unknown;
    output: unknown;
    metadata: Record<string, unknown>;
    completion_start_time: Date | null;
    latency: number | null;
    time_to_first_token: number | null;
    tags: string[];
    release: string | null;
    trace_name: string | null;
    parent_observation_id: string | null;
    scores_avg:
      | {
          name: string;
          value: number;
          dataType: ScoreDataTypeType;
          stringValue: string;
        }[]
      | undefined;
    score_categories: string[] | undefined;
    score_categories_tuples: [string, string | null, string][] | undefined;
    // Trace-level scores (observation_id NULL) live in their own aggregate;
    // exported rows merge them with the observation-level ones so the export
    // matches the UI's unified Scores column (LFE-10596).
    trace_scores_avg:
      | {
          name: string;
          value: number;
          dataType: ScoreDataTypeType;
          stringValue: string;
        }[]
      | undefined;
    trace_score_categories_tuples:
      | [string, string | null, string][]
      | undefined;
  };

  const asyncGenerator = queryClickhouseStream<EventRow>({
    query,
    params: queryParams,
    clickhouseConfigs: EVENTS_EXPORT_CLICKHOUSE_CONFIGS,
    tags: { projectId },
    preferredClickhouseService: "EventsReadOnly",
  });

  // Helper function to process a single event row
  const processEventRow = (
    bufferedRow: EventRow,
    commentsByEvent: Map<string, any[]>,
  ) => {
    // Process numeric/boolean scores (tuples from ClickHouse), merging the
    // observation-level and trace-level aggregates so the export matches the
    // UI's unified Scores column (LFE-10596).
    const numericScores = [
      ...(bufferedRow.scores_avg ?? []),
      ...(bufferedRow.trace_scores_avg ?? []),
    ].map((score: any) => ({
      name: score[0],
      value: score[1],
      dataType: score[2],
      stringValue: score[3],
    }));

    // Process categorical scores (tuples from ClickHouse)
    const categoricalScores = [
      ...(bufferedRow.score_categories_tuples ?? []),
      ...(bufferedRow.trace_score_categories_tuples ?? []),
    ].map((cat: [string, string | null, string]) => ({
      name: cat[0],
      value: null,
      dataType: cat[2],
      stringValue: cat[1],
    }));

    const outputScores: Record<string, string[] | number[]> =
      prepareScoresForOutput([...numericScores, ...categoricalScores]);

    // Get comments for this event (events use OBSERVATION type since they are observations)
    const eventComments = commentsByEvent.get(bufferedRow.id) ?? [];

    const eventRow: BatchExportEventsRow = {
      id: bufferedRow.id,
      traceId: bufferedRow.trace_id,
      traceName: normalizeEventsTraceName(bufferedRow.trace_name),
      type: bufferedRow.type,
      name: bufferedRow.name ?? "",
      startTime: bufferedRow.start_time,
      endTime: bufferedRow.end_time,
      completionStartTime: bufferedRow.completion_start_time,
      environment: bufferedRow.environment,
      version: bufferedRow.version,
      userId: bufferedRow.user_id,
      sessionId: bufferedRow.session_id,
      level: bufferedRow.level,
      statusMessage: bufferedRow.status_message,
      promptName: bufferedRow.prompt_name,
      promptId: bufferedRow.prompt_id,
      promptVersion: bufferedRow.prompt_version,
      modelId: bufferedRow.model_id,
      providedModelName: bufferedRow.provided_model_name,
      modelParameters: bufferedRow.model_parameters,
      usageDetails: bufferedRow.usage_details,
      costDetails: bufferedRow.cost_details,
      totalCost: bufferedRow.total_cost,
      input: bufferedRow.input,
      output: bufferedRow.output,
      metadata: bufferedRow.metadata,
      latencyMs: bufferedRow.latency,
      timeToFirstTokenMs: bufferedRow.time_to_first_token,
      tags: bufferedRow.tags,
      release: bufferedRow.release,
      parentObservationId: bufferedRow.parent_observation_id,
      scores: outputScores,
      comments: eventComments,
    };

    return getChunkWithFlattenedScores([eventRow], emptyScoreColumns)[0];
  };

  // Convert async generator to Node.js Readable stream
  let recordsProcessed = 0;

  return Readable.from(
    (async function* () {
      let rowBuffer: EventRow[] = [];
      let eventIds: string[] = [];

      for await (const row of asyncGenerator) {
        rowBuffer.push(row);
        eventIds.push(row.id);

        // Process in batches
        if (rowBuffer.length >= BATCH_SIZE) {
          // Fetch comments for this batch (events are observations)
          const commentsByEvent = await fetchCommentsForExport(
            projectId,
            "OBSERVATION",
            eventIds,
          );

          // Process each row in the buffer
          for (const bufferedRow of rowBuffer) {
            recordsProcessed++;
            if (recordsProcessed % 10000 === 0) {
              logger.info(
                `Streaming events for project ${projectId}: processed ${recordsProcessed} rows`,
              );
            }

            yield processEventRow(bufferedRow, commentsByEvent);
          }

          // Reset buffers
          rowBuffer = [];
          eventIds = [];
        }
      }

      // Process remaining rows in buffer
      if (rowBuffer.length > 0) {
        const commentsByEvent = await fetchCommentsForExport(
          projectId,
          "OBSERVATION",
          eventIds,
        );

        for (const bufferedRow of rowBuffer) {
          recordsProcessed++;
          if (recordsProcessed % 10000 === 0) {
            logger.info(
              `Streaming events for project ${projectId}: processed ${recordsProcessed} rows`,
            );
          }

          yield processEventRow(bufferedRow, commentsByEvent);
        }
      }
    })(),
  );
};

/**
 * Lightweight event stream for batch add-to-dataset.
 * Only fetches the fields needed for dataset item creation:
 * id, traceId, input, output, metadata.
 */
export const getEventsStreamForDataset = async (props: {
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

  const { queryBuilder } = buildEventsStreamQuery({
    projectId,
    cutoffCreatedAt,
    filter,
    searchQuery,
    searchType,
    rowLimit,
  });
  const { query, params: queryParams } = queryBuilder
    .selectFieldSet("core")
    .selectIO(false)
    .selectFieldSet("metadata")
    .buildWithParams();

  type DatasetEventRow = {
    id: string;
    trace_id: string;
    input: unknown;
    output: unknown;
    metadata: Record<string, unknown> | null;
  };

  const asyncGenerator = queryClickhouseStream<DatasetEventRow>({
    query,
    params: queryParams,
    clickhouseConfigs: {
      request_timeout: 180_000,
      clickhouse_settings: {
        http_send_timeout: 300,
        http_receive_timeout: 300,
      },
    },
    tags: { projectId },
    preferredClickhouseService: "EventsReadOnly",
  });

  return Readable.from(
    (async function* () {
      for await (const row of asyncGenerator) {
        yield {
          id: row.id,
          traceId: row.trace_id,
          input: row.input,
          output: row.output,
          metadata: row.metadata,
        };
      }
    })(),
  );
};

/**
 * Lightweight event stream for batch add-to-annotation-queue.
 * Only fetches the fields needed for annotation queue item creation:
 * id, traceId.
 */
export const getEventsStreamForAnnotationQueue = async (props: {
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

  const { queryBuilder } = buildEventsStreamQuery({
    projectId,
    cutoffCreatedAt,
    filter,
    searchQuery,
    searchType,
    rowLimit,
  });
  const { query, params: queryParams } = queryBuilder
    .selectFieldSet("core")
    .buildWithParams();

  type AnnotationQueueEventRow = {
    id: string;
    trace_id: string;
  };

  const asyncGenerator = queryClickhouseStream<AnnotationQueueEventRow>({
    query,
    params: queryParams,
    clickhouseConfigs: {
      request_timeout: 180_000,
      clickhouse_settings: {
        http_send_timeout: 300,
        http_receive_timeout: 300,
      },
    },
    tags: { projectId },
    preferredClickhouseService: "EventsReadOnly",
  });

  return Readable.from(
    (async function* () {
      for await (const row of asyncGenerator) {
        yield {
          id: row.id,
          traceId: row.trace_id,
        };
      }
    })(),
  );
};
