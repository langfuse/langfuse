/* eslint-disable @typescript-eslint/no-use-before-define */
import {
  BatchExportFileFormat,
  FilterCondition,
  matchesUiColumnMapping,
  type ScoreDataTypeType,
  TimeFilter,
  TracingSearchType,
  observationsTableCols,
  eventsTableCols,
} from "@langfuse/shared";
import {
  getDistinctScoreNames,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouseStream,
  ObservationRecordReadType,
  EventsObservationRecordReadType,
  observationsTableUiColumnDefinitions,
  eventsTableUiColumnDefinitions,
  enrichObservationWithModelData,
  createModelCache,
  convertObservation,
  convertEventsObservation,
  shouldSkipObservationsFinal,
  type PreferredClickhouseService,
} from "@langfuse/shared/src/server";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  StringFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  FilterList,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  createFilterFromFilterState,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  clickhouseSearchCondition,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  EventsQueryBuilder,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  eventSearchCondition,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  eventsScoresAggregation,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  eventsTracesScoresAggregation,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  toLevelAgnosticScoreFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  scoreBooleansAggregation,
} from "@langfuse/shared/src/server/queries/clickhouse-sql";
import { Readable } from "stream";
import { env } from "../../env";
import {
  getChunkWithFlattenedScores,
  prepareScoresForOutput,
} from "./getDatabaseReadStream";
import { fetchCommentsForExport } from "./fetchCommentsForExport";

const DEFAULT_BATCH_SIZE = 1000;
const REDUCED_BATCH_SIZE = 200; // Smaller batch for JSON/JSONL which hold parsed objects in memory

type ObservationStreamProps = {
  projectId: string;
  cutoffCreatedAt: Date;
  filter: FilterCondition[] | null;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  rowLimit?: number;
  fileFormat?: BatchExportFileFormat;
  // Snapshotted at dispatch time from the user's v4 beta flag (see
  // BatchExportQuerySchema). When true, read from the ClickHouse events table
  // instead of the legacy observations/traces tables.
  useEventsTable?: boolean;
  preferredClickhouseService?: PreferredClickhouseService;
};

export const getObservationStream = async (
  props: ObservationStreamProps,
): Promise<Readable> => {
  if (props.useEventsTable) {
    return getObservationStreamFromEvents(props);
  }

  const {
    projectId,
    cutoffCreatedAt,
    filter = [],
    searchQuery,
    searchType,
    rowLimit = env.BATCH_EXPORT_ROW_LIMIT,
  } = props;

  const isCsv = props.fileFormat === BatchExportFileFormat.CSV;
  const batchSize = isCsv ? DEFAULT_BATCH_SIZE : REDUCED_BATCH_SIZE;

  // Check if we should skip deduplication for OTEL projects
  const skipDedup = await shouldSkipObservationsFinal(projectId);

  const clickhouseConfigs = {
    request_timeout: 180_000, // 3 minutes
    clickhouse_settings: {
      join_algorithm: "partial_merge" as const,
      // Increase HTTP timeouts to prevent Code 209 errors during slow blob storage uploads
      // See: https://github.com/ClickHouse/ClickHouse/issues/64731
      http_send_timeout: 300,
      http_receive_timeout: 300,
    },
  };

  // Filter out trace-level filters since we don't join the traces table for filtering
  // This prevents batch export failures when trace-level filters are present
  const observationOnlyFilters = (filter ?? []).filter((f) => {
    const columnDef = observationsTableUiColumnDefinitions.find((col) =>
      matchesUiColumnMapping(col, f.column),
    );
    // Keep the filter if it's not a trace-level filter
    return columnDef?.clickhouseTableName !== "traces";
  });

  const distinctScoreNames = await getDistinctScoreNames({
    projectId,
    cutoffCreatedAt,
    filter: observationOnlyFilters,
    isTimestampFilter: (filter: FilterCondition): filter is TimeFilter => {
      return filter.column === "Start Time" && filter.type === "datetime";
    },
    clickhouseConfigs,
    preferredClickhouseService: props.preferredClickhouseService,
  });

  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const scoresFilter = new FilterList([
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    new StringFilter({
      clickhouseTable: "scores",
      field: "project_id",
      operator: "=",
      value: projectId,
    }),
  ]);

  const appliedScoresFilter = scoresFilter.apply();

  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const observationsFilter = new FilterList([
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    new StringFilter({
      clickhouseTable: "observations",
      field: "project_id",
      operator: "=",
      value: projectId,
      tablePrefix: "o",
    }),
  ]);

  observationsFilter.push(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    ...createFilterFromFilterState(
      [
        ...observationOnlyFilters,
        {
          column: "startTime",
          operator: "<" as const,
          value: cutoffCreatedAt,
          type: "datetime" as const,
        },
      ],
      observationsTableUiColumnDefinitions,
      observationsTableCols,
    ),
  );

  const appliedObservationsFilter = observationsFilter.apply();

  const search = clickhouseSearchCondition({
    query: searchQuery,
    searchType,
    tablePrefix: "o",
  });

  const query = `

      WITH scores_agg AS (
        SELECT
          trace_id,
          observation_id,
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
            trace_id,
            observation_id,
            name,
            avg(value) avg_value,
            string_value,
            data_type,
            comment
          FROM
            scores final
          WHERE ${appliedScoresFilter.query}
          GROUP BY
            trace_id,
            observation_id,
            name,
            string_value,
            data_type,
            comment,
            execution_trace_id
          ORDER BY
            trace_id
          ) tmp
        GROUP BY
          trace_id,
          observation_id
      )
      SELECT
        o.id as id,
        o.type as type,
        o.project_id as "project_id",
        o.name as name,
        o."model_parameters" as model_parameters,
        o.start_time as "start_time",
        o.end_time as "end_time",
        o.trace_id as "trace_id",
        o.completion_start_time as "completion_start_time",
        o.provided_usage_details as "provided_usage_details",
        o.usage_details as "usage_details",
        o.provided_cost_details as "provided_cost_details",
        o.cost_details as "cost_details",
        o.level as level,
        o.environment as "environment",
        o.status_message as "status_message",
        o.version as version,
        o.parent_observation_id as "parent_observation_id",
        o.created_at as "created_at",
        o.updated_at as "updated_at",
        o.provided_model_name as "provided_model_name",
        o.total_cost as "total_cost",
        o.prompt_id as "prompt_id",
        o.prompt_name as "prompt_name",
        o.prompt_version as "prompt_version",
        internal_model_id as "internal_model_id",
        if(isNull(end_time), NULL, date_diff('millisecond', start_time, end_time)) as latency,
        if(isNull(completion_start_time), NULL,  date_diff('millisecond', start_time, completion_start_time)) as "time_to_first_token",
        o.input as input,
        o.output as output,
        o.metadata as metadata,
        t.name as traceName,
        t.tags as traceTags,
        t.timestamp as traceTimestamp,
        t.user_id as userId,
        s.scores_avg as scores_avg,
        s.score_categories as score_categories,
        s.score_categories_tuples as score_categories_tuples
      FROM observations o
        LEFT JOIN traces t ON t.id = o.trace_id AND t.project_id = o.project_id
        LEFT JOIN scores_agg s ON s.trace_id = o.trace_id AND s.observation_id = o.id
      WHERE ${appliedObservationsFilter.query}
        ${search.query}
      ${skipDedup ? "" : "LIMIT 1 BY o.id, o.project_id"}
      limit {rowLimit: Int64}
  `;

  const asyncGenerator = queryClickhouseStream<
    ObservationRecordReadType & {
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
    } & {
      traceName: string;
      traceTags: string[];
      traceTimestamp: Date;
      userId: string | null;
    }
  >({
    query,
    params: {
      projectId,
      rowLimit,
      ...appliedScoresFilter.params,
      ...appliedObservationsFilter.params,
      ...search.params,
    },
    clickhouseConfigs,
    tags: { projectId },
    preferredClickhouseService: props.preferredClickhouseService,
  });

  // Helper function to process a single observation row
  const modelCache = createModelCache(projectId);
  const emptyScoreColumns = distinctScoreNames.reduce(
    (acc, name) => ({ ...acc, [name]: null }),
    {} as Record<string, null>,
  );

  type ObservationRow = ObservationRecordReadType & {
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
  } & {
    traceName: string;
    traceTags: string[];
    traceTimestamp: Date;
    userId: string | null;
  };

  const processObservationRow = async (
    bufferedRow: ObservationRow,
    commentsByObservation: Map<string, any[]>,
  ) => {
    // Fetch model data from cache (or database if not cached)
    const model = await modelCache.getModel(bufferedRow.internal_model_id);
    const modelData = enrichObservationWithModelData(model);

    // Process numeric/boolean scores (tuples from ClickHouse)
    const numericScores = (bufferedRow.scores_avg ?? []).map((score: any) => ({
      name: score[0],
      value: score[1],
      dataType: score[2],
      stringValue: score[3],
    }));

    // Process categorical scores (tuples from ClickHouse)
    const categoricalScores = (bufferedRow.score_categories_tuples ?? []).map(
      (cat) => ({
        name: cat[0],
        value: null,
        dataType: cat[2],
        stringValue: cat[1],
      }),
    );

    const outputScores: Record<string, string[] | number[]> =
      prepareScoresForOutput([...numericScores, ...categoricalScores]);

    // Get comments for this observation
    const observationComments = commentsByObservation.get(bufferedRow.id) ?? [];

    return getChunkWithFlattenedScores(
      [
        {
          ...convertObservation(bufferedRow, {
            truncated: false,
            shouldJsonParse: props.fileFormat !== BatchExportFileFormat.CSV,
          }),
          traceName: bufferedRow.traceName,
          traceTags: bufferedRow.traceTags,
          traceTimestamp: bufferedRow.traceTimestamp,
          userId: bufferedRow.userId,
          toolDefinitionsCount: null,
          toolCallsCount: null,
          ...modelData,
          scores: outputScores,
          comments: observationComments,
        },
      ],
      emptyScoreColumns,
    )[0];
  };

  // Convert async generator to Node.js Readable stream

  let recordsProcessed = 0;

  return Readable.from(
    (async function* () {
      let rowBuffer: ObservationRow[] = [];
      let observationIds: string[] = [];

      for await (const row of asyncGenerator) {
        rowBuffer.push(row);
        observationIds.push(row.id);

        // Process in batches
        if (rowBuffer.length >= batchSize) {
          // Fetch comments for this batch
          const commentsByObservation = await fetchCommentsForExport(
            projectId,
            "OBSERVATION",
            observationIds,
          );

          // Process each row in the buffer
          for (const bufferedRow of rowBuffer) {
            recordsProcessed++;

            yield await processObservationRow(
              bufferedRow,
              commentsByObservation,
            );
          }

          // Reset buffers
          rowBuffer = [];
          observationIds = [];
        }
      }

      // Process remaining rows in buffer
      if (rowBuffer.length > 0) {
        const commentsByObservation = await fetchCommentsForExport(
          projectId,
          "OBSERVATION",
          observationIds,
        );

        for (const bufferedRow of rowBuffer) {
          recordsProcessed++;
          yield await processObservationRow(bufferedRow, commentsByObservation);
        }
      }
    })(),
  );
};

/**
 * Events-table variant of getObservationStream for v4 users (useEventsTable
 * snapshot). Queries the denormalized ClickHouse events table — no joins to
 * the legacy observations/traces tables — and maps rows to the same field
 * names as the legacy observation export so the export schema stays stable.
 * traceTimestamp is not carried by the events table and is exported as null,
 * matching getObservationsWithModelDataFromEventsTable.
 */
const getObservationStreamFromEvents = async (
  props: ObservationStreamProps,
): Promise<Readable> => {
  const {
    projectId,
    cutoffCreatedAt,
    filter = [],
    searchQuery,
    searchType,
    rowLimit = env.BATCH_EXPORT_ROW_LIMIT,
  } = props;

  const isCsv = props.fileFormat === BatchExportFileFormat.CSV;
  const batchSize = isCsv ? DEFAULT_BATCH_SIZE : REDUCED_BATCH_SIZE;

  const clickhouseConfigs = {
    request_timeout: 180_000, // 3 minutes
    clickhouse_settings: {
      join_algorithm: "partial_merge" as const,
      // Increase HTTP timeouts to prevent Code 209 errors during slow blob storage uploads
      // See: https://github.com/ClickHouse/ClickHouse/issues/64731
      http_send_timeout: 300,
      http_receive_timeout: 300,
    },
  };

  // Trace-level filters are kept: the events table carries trace fields
  // denormalized, so they apply directly. Observation-scoped score filters
  // (`scores_avg` / `score_categories`, the "s." alias) are kept too — they are
  // rewritten below into a level-agnostic union across the obs (`s.`) and trace
  // (`ts.`) score CTEs so a trace-level score matches on export exactly as it
  // does in the UI (LFE-10596). Dropped are the explicit trace-only score
  // filters (the "ts." alias — the `traceScores.` escape hatch, not wired on
  // this export path) and comment filters (comments live in Postgres and are
  // resolved before the stream via applyCommentFilters).
  const exportableFilters = (filter ?? []).filter((f) => {
    const columnDef = eventsTableUiColumnDefinitions.find((col) =>
      matchesUiColumnMapping(col, f.column),
    );
    if (columnDef?.clickhouseTableName === "comments") return false;
    if (columnDef?.clickhouseTableName === "scores") {
      // Observation-scoped score columns select from the "s." alias,
      // trace-only ones from "ts.".
      return columnDef.clickhouseSelect.startsWith("s.");
    }
    return true;
  });

  const distinctScoreNames = await getDistinctScoreNames({
    projectId,
    cutoffCreatedAt,
    filter: exportableFilters,
    isTimestampFilter: (
      filterItem: FilterCondition,
    ): filterItem is TimeFilter =>
      filterItem.column === "Start Time" && filterItem.type === "datetime",
    clickhouseConfigs,
    // Same service as the values read below: a missing name is silently dropped.
    preferredClickhouseService: "EventsReadOnly",
  });

  const emptyScoreColumns = distinctScoreNames.reduce(
    (acc, name) => ({ ...acc, [name]: null }),
    {} as Record<string, null>,
  );

  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const eventsFilter = new FilterList(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    createFilterFromFilterState(
      [
        ...exportableFilters,
        {
          column: "startTime",
          operator: "<" as const,
          value: cutoffCreatedAt,
          type: "datetime" as const,
        },
      ],
      eventsTableUiColumnDefinitions,
      eventsTableCols,
    ).map(toLevelAgnosticScoreFilter),
  );

  const appliedEventsFilter = eventsFilter.apply();

  const search = eventSearchCondition({
    query: searchQuery,
    searchType,
  });

  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const eventsQuery = new EventsQueryBuilder({ projectId })
    .selectFieldSet("base")
    .selectIO(false) // Full I/O, no truncation
    .selectMetadataExpanded() // Full metadata values from events_full
    .selectRaw(
      "s.scores_avg as scores_avg",
      "s.score_categories as score_categories",
      "s.score_categories_tuples as score_categories_tuples",
      "ts.scores_avg as trace_scores_avg",
      "ts.score_categories_tuples as trace_score_categories_tuples",
    )
    .withCTE(
      "scores_agg",
      eventsScoresAggregation({ projectId, includeTupleEncoding: true }),
    )
    .leftJoin(
      "scores_agg s",
      "ON s.trace_id = e.trace_id AND s.observation_id = e.span_id",
    )
    // Trace-level scores are always joined and exported so the export matches
    // the UI's unified Scores column, and so the level-agnostic score-filter
    // union (which references `ts.*`) resolves (LFE-10596).
    .withCTE(
      "trace_scores_agg",
      eventsTracesScoresAggregation({
        projectId,
        hasScoreAggregationFilters: true,
        includeTupleEncoding: true,
      }),
    )
    .leftJoin(
      "trace_scores_agg AS ts",
      "ON ts.trace_id = e.trace_id AND ts.project_id = e.project_id",
    )
    .when(search.requiresEventsFull, (b) => b.forceFullTable())
    .where(appliedEventsFilter)
    .where(search)
    .whereRaw("e.is_deleted = 0")
    .orderByDefault()
    .limitBy("e.span_id", "e.project_id")
    .limit(rowLimit);

  const { query, params: queryParams } = eventsQuery.buildWithParams();

  type EventsObservationRow = EventsObservationRecordReadType & {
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
    // Trace-level scores (observation_id NULL), merged into the exported
    // scores so the export matches the UI's unified Scores column (LFE-10596).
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

  const asyncGenerator = queryClickhouseStream<EventsObservationRow>({
    query,
    params: queryParams,
    clickhouseConfigs,
    tags: { projectId },
    preferredClickhouseService: "EventsReadOnly",
  });

  const modelCache = createModelCache(projectId);

  const processEventsObservationRow = async (
    bufferedRow: EventsObservationRow,
    commentsByObservation: Map<string, any[]>,
  ) => {
    const converted = convertEventsObservation(
      bufferedRow,
      {
        truncated: false,
        shouldJsonParse: props.fileFormat !== BatchExportFileFormat.CSV,
      },
      true,
    );

    // Fetch model pricing from cache (or database if not cached)
    const model = await modelCache.getModel(converted.internalModelId);
    const modelData = enrichObservationWithModelData(model);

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
    ].map((cat) => ({
      name: cat[0],
      value: null,
      dataType: cat[2],
      stringValue: cat[1],
    }));

    const outputScores: Record<string, string[] | number[]> =
      prepareScoresForOutput([...numericScores, ...categoricalScores]);

    const observationComments = commentsByObservation.get(bufferedRow.id) ?? [];

    // Drop events-only fields so the exported row matches the legacy export
    // schema exactly: CSV headers are derived from the first row's keys in
    // insertion order, so both the column set and the column order must match
    // the legacy path. userId and traceName are destructured out here and
    // re-inserted below at their legacy positions; raw trace tags are exported
    // as traceTags instead, matching the legacy row shape.
    const {
      tags: _tags,
      sessionId: _sessionId,
      release: _release,
      bookmarked: _bookmarked,
      public: _public,
      isRootObservation: _isRootObservation,
      skillsAvailable: _skillsAvailable,
      skillsResourceLoaded: _skillsResourceLoaded,
      userId,
      traceName,
      ...observationFields
    } = converted;

    return getChunkWithFlattenedScores(
      [
        {
          ...observationFields,
          traceName,
          traceTags: converted.tags ?? [],
          traceTimestamp: null,
          userId,
          toolDefinitionsCount: converted.toolDefinitions
            ? Object.keys(converted.toolDefinitions).length
            : null,
          toolCallsCount: converted.toolCalls
            ? converted.toolCalls.length
            : null,
          ...modelData,
          scores: outputScores,
          comments: observationComments,
        },
      ],
      emptyScoreColumns,
    )[0];
  };

  return Readable.from(
    (async function* () {
      let rowBuffer: EventsObservationRow[] = [];
      let observationIds: string[] = [];

      for await (const row of asyncGenerator) {
        rowBuffer.push(row);
        observationIds.push(row.id);

        // Process in batches
        if (rowBuffer.length >= batchSize) {
          const commentsByObservation = await fetchCommentsForExport(
            projectId,
            "OBSERVATION",
            observationIds,
          );

          for (const bufferedRow of rowBuffer) {
            yield await processEventsObservationRow(
              bufferedRow,
              commentsByObservation,
            );
          }

          rowBuffer = [];
          observationIds = [];
        }
      }

      // Process remaining rows in buffer
      if (rowBuffer.length > 0) {
        const commentsByObservation = await fetchCommentsForExport(
          projectId,
          "OBSERVATION",
          observationIds,
        );

        for (const bufferedRow of rowBuffer) {
          yield await processEventsObservationRow(
            bufferedRow,
            commentsByObservation,
          );
        }
      }
    })(),
  );
};
