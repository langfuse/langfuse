import { OrderByState } from "../../interfaces/orderBy";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { scoreBooleansAggregation } from "../queries/clickhouse-sql/query-fragments";
import { tracesTableUiColumnDefinitions } from "../tableMappings/mapTracesTable";
import { tracesTableCols } from "../../tableDefinitions/tracesTable";
import { findUiColumnMapping } from "../../tableDefinitions/types";
import { FilterState } from "../../types";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  StringFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  StringOptionsFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  DateTimeFilter,
} from "../queries/clickhouse-sql/clickhouse-filter";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  getProjectIdDefaultFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  createFilterFromFilterState,
} from "../queries/clickhouse-sql/factory";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { orderByToClickhouseSql } from "../queries/clickhouse-sql/orderby-factory";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { clickhouseSearchCondition } from "../queries/clickhouse-sql/search";
import { TraceRecordReadType } from "../repositories/definitions";
import Decimal from "decimal.js";
import { ScoreAggregate } from "../../features/scores/interfaces/ui/types";
import {
  OBSERVATIONS_TO_TRACE_INTERVAL,
  SCORE_TO_TRACE_OBSERVATIONS_INTERVAL,
} from "../repositories/constants";
import {
  parseClickhouseUTCDateTimeFormat,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouse,
} from "../repositories/clickhouse";
import { reduceUsageOrCostDetails } from "../repositories/observations_converters";
import { TracingSearchType } from "../../interfaces/search";
import { ObservationLevelType } from "../../domain/observations";
import { TraceDomain } from "../../domain/traces";
import { ClickHouseClientConfigOptions } from "@clickhouse/client";
import {
  shouldSkipObservationsFinal,
  shouldSkipScoresDedup,
} from "../clickhouse/queryOptions";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import type { TraceDeleteBatchActionCursor } from "../../features/batchAction/types";
import { traceDeleteCutoffFilter } from "../../features/batchAction/traceDeletePredicate";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  planScoreFilterPushdown,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  resolveScoreDataRequirement,
} from "../queries/clickhouse-sql/score-filter-pushdown";

export type TracesTableReturnType = Pick<
  TraceRecordReadType,
  | "project_id"
  | "id"
  | "name"
  | "timestamp"
  | "bookmarked"
  | "release"
  | "version"
  | "user_id"
  | "session_id"
  | "environment"
  | "tags"
  | "public"
>;

export type TracesTableUiReturnType = Pick<
  TraceDomain,
  | "id"
  | "projectId"
  | "timestamp"
  | "tags"
  | "bookmarked"
  | "name"
  | "release"
  | "version"
  | "userId"
  | "environment"
  | "sessionId"
  | "public"
>;

export type TracesMetricsUiReturnType = {
  id: string;
  projectId: string;
  promptTokens: bigint;
  completionTokens: bigint;
  totalTokens: bigint;
  latency: number | null;
  level: ObservationLevelType;
  observationCount: bigint;
  calculatedTotalCost: Decimal | null;
  calculatedInputCost: Decimal | null;
  calculatedOutputCost: Decimal | null;
  scores: ScoreAggregate;
  usageDetails: Record<string, number>;
  costDetails: Record<string, number>;
  errorCount: bigint;
  warningCount: bigint;
  defaultCount: bigint;
  debugCount: bigint;
};

export const convertToUiTableRows = (
  row: TracesTableReturnType,
): TracesTableUiReturnType => {
  return {
    id: row.id,
    projectId: row.project_id,
    timestamp: parseClickhouseUTCDateTimeFormat(row.timestamp),
    tags: row.tags,
    bookmarked: row.bookmarked,
    name: row.name ?? null,
    release: row.release ?? null,
    version: row.version ?? null,
    userId: row.user_id ?? null,
    environment: row.environment ?? null,
    sessionId: row.session_id ?? null,
    public: row.public,
  };
};

export const convertToUITableMetrics = (
  row: TracesTableMetricsClickhouseReturnType,
): Omit<TracesMetricsUiReturnType, "scores"> => {
  // Both are aggregates, not raw buckets: reduceUsageOrCostDetails sums every
  // bucket whose key contains "input"/"output"
  const usageDetails = reduceUsageOrCostDetails(row.usage_details);
  const costDetails = reduceUsageOrCostDetails(row.cost_details);

  return {
    id: row.id,
    projectId: row.project_id,
    latency: Number(row.latency),
    promptTokens: BigInt(usageDetails.input ?? 0),
    completionTokens: BigInt(usageDetails.output ?? 0),
    totalTokens: BigInt(usageDetails.total ?? 0),
    usageDetails: Object.fromEntries(
      Object.entries(row.usage_details).map(([key, value]) => [
        key,
        Number(value),
      ]),
    ),
    costDetails: Object.fromEntries(
      Object.entries(row.cost_details).map(([key, value]) => [
        key,
        Number(value),
      ]),
    ),
    observationCount: BigInt(row.observation_count ?? 0),
    calculatedTotalCost: row.cost_details?.total
      ? new Decimal(row.cost_details.total)
      : null,
    calculatedInputCost: costDetails.input
      ? new Decimal(costDetails.input)
      : null,
    calculatedOutputCost: costDetails.output
      ? new Decimal(costDetails.output)
      : null,
    level: row.level,
    debugCount: BigInt(row.debug_count ?? 0),
    warningCount: BigInt(row.warning_count ?? 0),
    errorCount: BigInt(row.error_count ?? 0),
    defaultCount: BigInt(row.default_count ?? 0),
  };
};

export type TracesTableMetricsClickhouseReturnType = {
  id: string;
  project_id: string;
  timestamp: Date;
  level: ObservationLevelType;
  observation_count: number | null;
  latency: string | null;
  usage_details: Record<string, number>;
  cost_details: Record<string, number>;
  scores_avg: Array<{ name: string; avg_value: number }>;
  error_count: number | null;
  warning_count: number | null;
  default_count: number | null;
  debug_count: number | null;
};

export type FetchTracesTableProps = {
  select: "count" | "rows" | "metrics" | "identifiers";
  projectId: string;
  filter: FilterState;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
  tags?: Record<string, string>;
  traceDeleteCursor?: TraceDeleteBatchActionCursor | null;
  traceDeleteCursorOrder?: boolean;
};

// Define return type mapping for better type safety
type SelectReturnTypeMap = {
  count: { count: string };
  metrics: TracesTableMetricsClickhouseReturnType;
  rows: TracesTableReturnType;
  identifiers: { id: string; projectId: string; timestamp: string };
};

// Function overloads for type-safe select-specific returns
async function getTracesTableGeneric(
  props: FetchTracesTableProps & { select: "count" },
): Promise<Array<SelectReturnTypeMap["count"]>>;

async function getTracesTableGeneric(
  props: FetchTracesTableProps & { select: "metrics" },
): Promise<Array<SelectReturnTypeMap["metrics"]>>;

async function getTracesTableGeneric(
  props: FetchTracesTableProps & { select: "rows" },
): Promise<Array<SelectReturnTypeMap["rows"]>>;

async function getTracesTableGeneric(
  props: FetchTracesTableProps & { select: "identifiers" },
): Promise<Array<SelectReturnTypeMap["identifiers"]>>;

// Implementation with union type for internal use
async function getTracesTableGeneric(
  props: FetchTracesTableProps,
): Promise<Array<SelectReturnTypeMap[keyof SelectReturnTypeMap]>>;

async function getTracesTableGeneric(props: FetchTracesTableProps) {
  const {
    select,
    projectId,
    filter,
    orderBy,
    limit,
    page,
    searchQuery,
    searchType,
    clickhouseConfigs,
    traceDeleteCursor,
    traceDeleteCursorOrder,
  } = props;

  // OTel projects use immutable spans - no need for deduplication
  const skipObservationsDedup = await shouldSkipObservationsFinal(projectId);

  const { tracesFilter, scoresFilter, observationsFilter } =
    getProjectIdDefaultFilter(projectId, { tracesPrefix: "t" });

  tracesFilter.push(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    ...createFilterFromFilterState(
      filter,
      tracesTableUiColumnDefinitions,
      tracesTableCols,
    ),
  );

  const traceIdFilter = tracesFilter.find(
    (f) => f.clickhouseTable === "traces" && f.field === "id",
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ) as StringFilter | StringOptionsFilter | undefined;

  traceIdFilter
    ? scoresFilter.push(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new StringOptionsFilter({
          clickhouseTable: "scores",
          field: "trace_id",
          operator: "any of",
          values:
            // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
            traceIdFilter instanceof StringFilter
              ? [traceIdFilter.value]
              : traceIdFilter.values,
        }),
      )
    : null;
  traceIdFilter
    ? observationsFilter.push(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new StringOptionsFilter({
          clickhouseTable: "observations",
          field: "trace_id",
          operator: "any of",
          values:
            // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
            traceIdFilter instanceof StringFilter
              ? [traceIdFilter.value]
              : traceIdFilter.values,
        }),
      )
    : null;

  // for query optimisation, we have to add the timeseries filter to observations + scores as well
  // stats show, that 98% of all observations have their start_time larger than trace.timestamp - 5 min
  const timeStampFilter = tracesFilter.find(
    (f) =>
      f.field === "timestamp" && (f.operator === ">=" || f.operator === ">"),
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ) as DateTimeFilter | undefined;

  const ordersByScoreData =
    findUiColumnMapping(tracesTableUiColumnDefinitions, orderBy?.column)
      ?.clickhouseTableName === "scores";
  const requiresScoresJoin =
    tracesFilter.find((f) => f.clickhouseTable === "scores") !== undefined ||
    ordersByScoreData;

  const requiresObservationsJoin =
    tracesFilter.find((f) => f.clickhouseTable === "observations") !==
      undefined ||
    findUiColumnMapping(tracesTableUiColumnDefinitions, orderBy?.column)
      ?.clickhouseTableName === "observations";

  const tracesFilterRes = tracesFilter.apply();
  const scoresFilterRes = scoresFilter.apply();
  const observationFilterRes = observationsFilter.apply();
  const scoreRowsFilter = planScoreFilterPushdown({
    filters: tracesFilter,
    scoreDataRequirement: resolveScoreDataRequirement({
      selectsScoreData: select === "metrics",
      ordersByScoreData,
    }),
  });

  const observationsAndScoresCTE = `
    WITH observations_stats AS (
      SELECT
        COUNT(*) AS observation_count,
        sumMap(usage_details) as usage_details,
        SUM(total_cost) AS total_cost,
        if(min(end_time) IS NULL, NULL, date_diff('millisecond', least(min(start_time), min(end_time)), greatest(max(start_time), max(end_time)))) as latency_milliseconds,
        countIf(level = 'ERROR') as error_count,
        countIf(level = 'WARNING') as warning_count,
        countIf(level = 'DEFAULT') as default_count,
        countIf(level = 'DEBUG') as debug_count,
        multiIf(
          arrayExists(x -> x = 'ERROR', groupArray(level)), 'ERROR',
          arrayExists(x -> x = 'WARNING', groupArray(level)), 'WARNING',
          arrayExists(x -> x = 'DEFAULT', groupArray(level)), 'DEFAULT',
          'DEBUG'
        ) AS aggregated_level,
        sumMap(cost_details) as cost_details,
        trace_id,
        project_id
      FROM observations o ${skipObservationsDedup ? "" : "FINAL"}
      WHERE o.project_id = {projectId: String}
        ${timeStampFilter ? `AND o.start_time >= {traceTimestamp: DateTime64(3)} - ${OBSERVATIONS_TO_TRACE_INTERVAL}` : ""}
        ${observationsFilter ? `AND ${observationFilterRes.query}` : ""}
      GROUP BY trace_id, project_id
    ),
         scores_avg AS (
           SELECT
             project_id,
             trace_id,
             -- For numeric scores, use tuples of (name, avg_value)
             groupArrayIf(
               tuple(name, avg_value),
               data_type IN ('NUMERIC', 'BOOLEAN')
             ) AS scores_avg,
             -- For categorical scores, use name:value format for improved query performance
             groupArrayIf(
               concat(name, ':', string_value),
               data_type = 'CATEGORICAL' AND notEmpty(string_value)
             ) AS score_categories,
             ${scoreBooleansAggregation()} AS score_booleans
           FROM (
                  SELECT
                    project_id,
                    trace_id,
                    name,
                    data_type,
                    string_value,
                    avg(value) as avg_value
                  FROM scores s ${shouldSkipScoresDedup(projectId) ? "" : "FINAL"}
                  WHERE
                    project_id = {projectId: String}
                    ${timeStampFilter ? `AND s.timestamp >= {traceTimestamp: DateTime64(3)} - ${SCORE_TO_TRACE_OBSERVATIONS_INTERVAL}` : ""}
                    ${scoresFilterRes ? `AND ${scoresFilterRes.query}` : ""}
                    ${scoreRowsFilter ? `AND ${scoreRowsFilter.query}` : ""}
                  GROUP BY
                    project_id,
                    trace_id,
                    name,
                    data_type,
                    string_value
                ) tmp
           GROUP BY project_id, trace_id
         )
  `;

  let sqlSelect: string;
  switch (select) {
    case "count":
      // Using uniqExact here as we need the correct count to handle pagination right
      sqlSelect = "uniqExact(t.id) as count";
      break;
    case "metrics":
      sqlSelect = `
        t.id as id,
        t.project_id as project_id,
        t.timestamp as timestamp,
        o.latency_milliseconds / 1000 as latency,
        o.cost_details as cost_details,
        o.usage_details as usage_details,
        o.aggregated_level as level,
        o.error_count as error_count,
        o.warning_count as warning_count,
        o.default_count as default_count,
        o.debug_count as debug_count,
        o.observation_count as observation_count,
        s.scores_avg as scores_avg,
        s.score_categories as score_categories,
        t.public as public`;
      break;
    case "rows":
      sqlSelect = `
        t.id as id,
        t.project_id as project_id,
        t.timestamp as timestamp,
        t.tags as tags,
        t.bookmarked as bookmarked,
        t.name as name,
        t.release as release,
        t.version as version,
        t.user_id as user_id,
        t.environment as environment,
        t.session_id as session_id,
        t.public as public`;
      break;
    case "identifiers":
      sqlSelect = `
        t.id as id,
        t.project_id as projectId,
        t.timestamp as timestamp`;
      break;
    default:
      throw new Error(`Unknown select type: ${select}`);
  }

  const search = clickhouseSearchCondition({
    query: searchQuery,
    searchType,
    tablePrefix: "t",
  });

  const defaultOrder = orderBy?.order && orderBy?.column === "timestamp";
  const orderByCols = [
    ...tracesTableUiColumnDefinitions,
    {
      clickhouseSelect: "toDate(t.timestamp)",
      uiTableName: "timestamp_to_date",
      uiTableId: "timestamp_to_date",
      clickhouseTableName: "traces",
    },
    {
      clickhouseSelect: "t.event_ts",
      uiTableName: "event_ts",
      uiTableId: "event_ts",
      clickhouseTableName: "traces",
    },
  ];
  const chOrderBy = orderByToClickhouseSql(
    [
      defaultOrder
        ? [
            {
              column: "timestamp_to_date",
              order: orderBy.order,
            },
            { column: "timestamp", order: orderBy.order },
            { column: "event_ts", order: "DESC" as "DESC" },
          ]
        : null,
      orderBy ?? null,
    ].flat(),
    orderByCols,
  );
  const canonicalTraceDeleteOrder =
    select === "identifiers" && traceDeleteCursorOrder;
  const usesNonFinalTraceReadPath = defaultOrder || canonicalTraceDeleteOrder;
  const effectiveOrderBy = canonicalTraceDeleteOrder
    ? "ORDER BY t.timestamp DESC, t.id DESC, t.event_ts DESC"
    : chOrderBy;
  const cursorClause =
    canonicalTraceDeleteOrder && traceDeleteCursor
      ? `
    -- Cursor follows ORDER BY (timestamp DESC, id DESC). Older timestamps
    -- must pass regardless of how their ids compare to the cursor id.
    AND (
      t.timestamp < {cursorTimestamp: DateTime64(3)}
      OR (
        t.timestamp = {cursorTimestamp: DateTime64(3)}
        AND t.id < {cursorTraceId: String}
      )
    )`
      : "";
  const limitByClause =
    ["metrics", "rows", "identifiers"].includes(select) &&
    usesNonFinalTraceReadPath
      ? "LIMIT 1 BY id, project_id"
      : "";
  const limitClause = (() => {
    if (limit !== undefined && traceDeleteCursorOrder) {
      return "LIMIT {limit: Int32}";
    }
    if (limit !== undefined && page !== undefined) {
      return "LIMIT {limit: Int32} OFFSET {offset: Int32}";
    }
    return "";
  })();

  // complex query ahead:
  // - we only join scores and observations if we really need them to speed up default views
  // - we use FINAL on traces only in case we not need to order by something different than time. Otherwise we cannot guarantee correct reads.
  // - we filter the observations and scores as much as possible before joining them to traces.
  // - we order by todate(timestamp), event_ts desc per default and do not use FINAL.
  //   In this case, CH is able to read the data only from the latest date from disk and filtering them in memory. No need to read all data e.g. for 1 month from disk.

  const query = `
    ${observationsAndScoresCTE}

    SELECT ${sqlSelect}
    -- FINAL is used for non default ordering.
    FROM traces t  ${usesNonFinalTraceReadPath || select === "count" ? "" : "FINAL"}
    ${select === "metrics" || requiresObservationsJoin ? `LEFT JOIN observations_stats o on o.project_id = t.project_id and o.trace_id = t.id` : ""}
    ${select === "metrics" || requiresScoresJoin ? `LEFT JOIN scores_avg s on s.project_id = t.project_id and s.trace_id = t.id` : ""}
    WHERE t.project_id = {projectId: String}
    ${tracesFilterRes ? `AND ${tracesFilterRes.query}` : ""}
    ${cursorClause}
    ${search.query}
    ${effectiveOrderBy}
    -- This is used for metrics and row queries. Count has only one result.
    -- This is only used for default ordering. Otherwise, we use final.
    ${limitByClause}
    ${limitClause}
  `;

  const res = await queryClickhouse<
    SelectReturnTypeMap[keyof SelectReturnTypeMap]
  >({
    query: query,
    params: {
      limit: limit,
      offset: limit && page ? limit * page : 0,
      traceTimestamp: timeStampFilter?.value.getTime(),
      ...(traceDeleteCursor
        ? {
            cursorTimestamp: convertDateToClickhouseDateTime(
              new Date(traceDeleteCursor.timestamp),
            ),
            cursorTraceId: traceDeleteCursor.traceId,
          }
        : {}),
      projectId: projectId,
      ...tracesFilterRes.params,
      ...observationFilterRes.params,
      ...scoresFilterRes.params,
      ...scoreRowsFilter?.params,
      ...search.params,
    },
    tags: { ...(props.tags ?? {}), projectId },
    clickhouseConfigs,
  });

  return res;
}

export const getTracesTableCount = async (props: {
  projectId: string;
  filter: FilterState;
  searchQuery?: string;
  searchType: TracingSearchType[];
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
}) => {
  const countRows = await getTracesTableGeneric({
    select: "count",
    ...props,
  });

  const converted = countRows.map((row) => ({
    count: Number(row.count),
  }));

  return converted.length > 0 ? converted[0].count : 0;
};

export const getTracesTableMetrics = async (props: {
  projectId: string;
  filter: FilterState;
  searchQuery?: string;
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
}): Promise<Array<Omit<TracesMetricsUiReturnType, "scores">>> => {
  const countRows = await getTracesTableGeneric({
    select: "metrics",
    ...props,
  });

  return countRows.map(convertToUITableMetrics);
};

export const getTracesTable = async (p: {
  projectId: string;
  filter: FilterState;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
}) => {
  const {
    projectId,
    filter,
    searchQuery,
    searchType,
    orderBy,
    limit,
    page,
    clickhouseConfigs,
  } = p;
  const rows = await getTracesTableGeneric({
    select: "rows",
    projectId,
    filter,
    searchQuery,
    searchType,
    orderBy,
    limit,
    page,
    clickhouseConfigs,
  });

  return rows.map(convertToUiTableRows);
};

export const getTraceIdentifiers = async (props: {
  projectId: string;
  filter: FilterState;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
}) => {
  const {
    projectId,
    filter,
    searchQuery,
    searchType,
    orderBy,
    limit,
    page,
    clickhouseConfigs,
  } = props;
  const identifiers = await getTracesTableGeneric({
    select: "identifiers",
    projectId,
    filter,
    searchQuery,
    searchType,
    orderBy,
    limit,
    page,
    clickhouseConfigs,
  });

  return identifiers.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    timestamp: parseClickhouseUTCDateTimeFormat(row.timestamp),
  }));
};

export const getTraceDeleteCursorPageFromTraces = async (props: {
  projectId: string;
  filter: FilterState;
  cutoffCreatedAt: Date;
  cursor?: TraceDeleteBatchActionCursor | null;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  limit: number;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
}) => {
  const identifiers = await getTracesTableGeneric({
    select: "identifiers",
    projectId: props.projectId,
    filter: [
      ...props.filter,
      traceDeleteCutoffFilter("traces", props.cutoffCreatedAt),
    ],
    searchQuery: props.searchQuery,
    searchType: props.searchType,
    limit: props.limit,
    clickhouseConfigs: props.clickhouseConfigs,
    traceDeleteCursor: props.cursor ?? null,
    traceDeleteCursorOrder: true,
  });

  return identifiers.map((row) => ({
    traceId: row.id,
    timestamp: parseClickhouseUTCDateTimeFormat(row.timestamp).toISOString(),
  }));
};
