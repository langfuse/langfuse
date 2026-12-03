/* eslint-disable @typescript-eslint/no-use-before-define */
import { ClickHouseClientConfigOptions } from "@clickhouse/client";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { OrderByState } from "../../interfaces/orderBy";
import { FilterState } from "../../types";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  ALL_SESSION_EVENTS_FIELDS,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  CTEQueryBuilder,
  type SessionEventsFields,
} from "../queries/clickhouse-sql/event-query-builder";
import { normalizeSessionCounts } from "../clickhouse/sessionCounts";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  DateTimeFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  FilterList,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  StringOptionsFilter,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  filtersRequireEventsFull,
} from "../queries/clickhouse-sql/clickhouse-filter";
import { metadataFilterCanPruneEventsFull } from "../clickhouse/eventsFullPruning";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { orderByToClickhouseSql } from "../queries/clickhouse-sql/orderby-factory";
import {
  type SessionEventsField,
  type SessionEventsMetricsRow,
  traceAggregationSelects,
} from "../repositories/events-selects";

// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { createFilterFromFilterState } from "../queries/clickhouse-sql/factory";
import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  eventsSessionsAggregation,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  eventsSessionScoresAggregation,
} from "../queries/clickhouse-sql/query-fragments";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouse,
  parseClickhouseUTCDateTimeFormat,
} from "../repositories/clickhouse";

import {
  sessionEventsCols,
  sessionEventsOrderByCols,
} from "../tableMappings/mapSessionTable";
import { sessionsEventsViewCols } from "../../tableDefinitions/sessionsView";
import { findUiColumnMapping } from "../../tableDefinitions/types";
import {
  sessionTraceFilterSchema,
  sessionTraceFilterColumns,
} from "../../features/filters/sessionTraceFilters";
import { tracesTableUiColumnDefinitions } from "../tableMappings/mapTracesTable";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { buildEventsObservationRowSelection } from "../queries/clickhouse-sql/events-observation-row-selection";

export type SessionTraceFromEvents = {
  id: string;
  name: string | null;
  timestamp: Date;
  environment: string | null;
  userId: string | null;
  observationCount: number;
  latencyMs: number | null;
};

export const getSessionTracesFromEvents = async (props: {
  projectId: string;
  sessionId: string;
  filter: FilterState;
  limit?: number;
  traceIds?: string[];
}) => {
  const { projectId, sessionId } = props;
  let builder = getClickhouseKysely()
    .selectFrom("events as e")
    // No input, output or metadata, so `events` routes to `events_core`.
    // `project_id` is a GROUP BY key.
    .select(
      traceAggregationSelects([
        "id",
        "project_id",
        "name",
        "timestamp",
        "environment",
        "user_id",
        "latency_milliseconds",
        "observation_count",
      ]),
    )
    .where("e.session_id", "=", sessionId)
    .groupBy(["trace_id", "project_id"])
    .orderBy("timestamp", "asc");
  if (props.traceIds)
    builder = builder.where("e.trace_id", "in", props.traceIds);
  const { sql: tracesQuery, params: tracesParams } = compileClickhouseQuery(
    builder,
    projectId,
  );
  const filters = sessionTraceFilterSchema.parse(props.filter);
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const traceFilters = new FilterList(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    createFilterFromFilterState(
      filters.filter((filter) => filter.column === "traceName"),
      tracesTableUiColumnDefinitions,
      sessionTraceFilterColumns,
    ),
  ).apply();
  const observationFilters = filters.filter(
    (filter) => filter.column !== "traceName",
  );
  const sessionTraceIdsQuery = compileClickhouseQuery(
    builder.clearSelect().select("e.trace_id").clearGroupBy().clearOrderBy(),
    projectId,
  );
  let observationQuery: {
    query: string;
    params: Record<string, unknown>;
  } | null = null;
  if (observationFilters.length > 0) {
    const { queryBuilder } = buildEventsObservationRowSelection({
      projectId,
      filter: observationFilters,
    });
    observationQuery = queryBuilder
      .selectRaw("e.trace_id")
      .whereRaw("e.is_deleted = 0")
      .whereRaw(
        `e.trace_id IN (${sessionTraceIdsQuery.sql})`,
        sessionTraceIdsQuery.params,
      )
      .buildWithParams();
  }
  const query =
    filters.length === 0
      ? tracesQuery
      : `
    WITH session_traces AS (${tracesQuery})
    SELECT t.* FROM session_traces t
    WHERE 1 = 1 ${traceFilters.query ? `AND ${traceFilters.query}` : ""}
      ${observationQuery ? `AND t.id IN (${observationQuery.query})` : ""}
    ORDER BY t.timestamp ASC
  `;

  const params =
    filters.length === 0
      ? tracesParams
      : {
          ...tracesParams,
          ...traceFilters.params,
          ...observationQuery?.params,
          ...sessionTraceIdsQuery.params,
          projectId,
        };

  const rows = await queryClickhouse<{
    id: string;
    name: string | null;
    timestamp: string;
    environment: string | null;
    user_id: string | null;
    observation_count: number | string;
    latency_milliseconds: number | string | null;
  }>({
    query: props.limit
      ? `${query} LIMIT ${Math.max(1, Math.floor(props.limit))}`
      : query,
    params,
    tags: { projectId },
    preferredClickhouseService: "EventsReadOnly",
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    timestamp: parseClickhouseUTCDateTimeFormat(row.timestamp),
    environment: row.environment,
    userId: row.user_id,
    observationCount: Number(row.observation_count),
    latencyMs:
      row.latency_milliseconds === null
        ? null
        : Number(row.latency_milliseconds),
  }));
};

export const getSessionsTableCountFromEvents = async (props: {
  projectId: string;
  filter: FilterState;
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
}) => {
  const rows = await getSessionsTableFromEventsGeneric<{ count: string }>({
    select: "count",
    projectId: props.projectId,
    filter: props.filter,
    orderBy: props.orderBy,
    limit: props.limit,
    page: props.page,
  });

  return rows.length > 0 ? Number(rows[0].count) : 0;
};

export const getSessionsTableFromEvents = async <
  F extends SessionEventsField,
>(props: {
  projectId: string;
  filter: FilterState;
  fields: SessionEventsFields<F>;
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
}) => {
  const rows = await getSessionsTableFromEventsGeneric<
    Pick<SessionEventsMetricsRow, F>
  >({
    select: { fields: props.fields },
    projectId: props.projectId,
    filter: props.filter,
    orderBy: props.orderBy,
    limit: props.limit,
    page: props.page,
    clickhouseConfigs: props.clickhouseConfigs,
  });

  return rows.map(normalizeSessionCounts);
};

export type FetchSessionsTableFromEventsProps = {
  select: "count" | { fields: SessionEventsFields<SessionEventsField> };
  projectId: string;
  filter: FilterState;
  searchQuery?: string;
  orderBy?: OrderByState;
  limit?: number;
  page?: number;
  tags?: Record<string, string>;
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
};

const getSessionsTableFromEventsGeneric = async <T>(
  props: FetchSessionsTableFromEventsProps,
) => {
  const { select, projectId, filter, orderBy, limit, page, clickhouseConfigs } =
    props;

  const nullMetadataFilter = filter.find(
    (candidate) =>
      candidate.type === "null" &&
      findUiColumnMapping(sessionEventsCols, candidate.column)?.uiTableId ===
        "metadata",
  );
  if (nullMetadataFilter) {
    throw new InvalidRequestError(
      `Invalid filter type 'null' for column '${nullMetadataFilter.column}'. Expected filter type 'stringObject'.`,
    );
  }

  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const sessionFilters = new FilterList(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    createFilterFromFilterState(
      filter,
      sessionEventsCols,
      sessionsEventsViewCols,
    ),
  );
  const sessionsFilterRes = sessionFilters.apply();

  const traceTimestampFilter = sessionFilters.find(
    (f) =>
      f.field === "min_timestamp" &&
      (f.operator === ">=" || f.operator === ">"),
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ) as DateTimeFilter | undefined;

  // Only push the session_id filter into the inner aggregation CTE for
  // "any of": withSessionIds always emits `session_id IN (...)`, which would
  // contradict the outer `NOT IN (...)` for "none of" and yield empty results.
  const sessionIdFilter = sessionFilters.find(
    (f) =>
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      f instanceof StringOptionsFilter &&
      f.field === "session_id" &&
      f.operator === "any of",
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ) as StringOptionsFilter | undefined;

  const requiresScoresJoin =
    sessionFilters.some((f) => f.clickhouseTable === "scores") ||
    findUiColumnMapping(sessionEventsOrderByCols, orderBy?.column)
      ?.clickhouseTableName === "scores";
  const requiresMetadata = sessionFilters.some(
    (filter) =>
      filter.clickhouseTable === "events_proto" && filter.field === "metadata",
  );
  const fullTable = filtersRequireEventsFull(sessionFilters);
  const metadataSessionPrefilter = fullTable
    ? buildMetadataSessionPrefilter(filter)
    : null;
  const toolColumns = ["toolNames", "calledToolNames", "toolCalls"];
  const requiresTools =
    filter.some((item) => toolColumns.includes(item.column)) ||
    (orderBy != null && toolColumns.includes(orderBy.column));

  const orderBySql = orderByToClickhouseSql(
    orderBy ?? null,
    sessionEventsOrderByCols,
  );

  const buildQuery = (
    cteName: "session_data" | "page_sessions",
    columns: FetchSessionsTableFromEventsProps["select"],
    pageSessions?: { query: string; params: Record<string, unknown> },
  ) => {
    // Build the session aggregation CTE
    const sessionsBuilder = eventsSessionsAggregation({
      projectId,
      fields: ALL_SESSION_EVENTS_FIELDS,
      sessionIds: sessionIdFilter?.values,
      startTimeFrom: traceTimestampFilter
        ? convertDateToClickhouseDateTime(traceTimestampFilter.value)
        : null,
      includeMetadata: requiresMetadata,
      includeTools: requiresTools,
      fullTable,
      // The page subquery has already applied the prefilter.
      metadataSessionPrefilter: pageSessions ? null : metadataSessionPrefilter,
    });
    if (pageSessions) {
      sessionsBuilder.whereRaw(
        `session_id IN (${pageSessions.query})`,
        pageSessions.params,
      );
    }

    // Compose query using CTEQueryBuilder
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    let queryBuilder = new CTEQueryBuilder()
      .withCTEFromBuilder(cteName, sessionsBuilder)
      .from(cteName, "s");

    // Conditionally add scores CTE
    if (requiresScoresJoin) {
      queryBuilder = queryBuilder
        .withCTE("scores_agg", eventsSessionScoresAggregation({ projectId }))
        .leftJoin(
          "scores_agg",
          "sc",
          "ON sc.project_id = {projectId: String} AND sc.score_session_id = s.session_id",
        );
    }

    if (columns === "count") {
      queryBuilder.select("count(s.session_id) as count");
    } else {
      queryBuilder.selectColumns(
        ...columns.fields.map((field) => `s.${field}` as const),
      );
    }

    // Apply filters, ordering, and pagination
    if (sessionsFilterRes.query) {
      queryBuilder.whereRaw(sessionsFilterRes.query, sessionsFilterRes.params);
    }

    if (orderBySql) {
      queryBuilder.orderBy(orderBySql);
    }

    // The page subquery has already applied the pagination.
    if (!pageSessions && limit !== undefined && page !== undefined) {
      queryBuilder.limit(limit, limit * page);
    }

    return queryBuilder.buildWithParams();
  };

  // A page of rows is read in two steps within one query. The subquery ranks
  // the sessions selecting only session_id, so ClickHouse computes just the
  // aggregates that filters and ordering read for every session in the
  // window. The outer query then computes the requested fields for the
  // page's sessions only, over the same events, so the values are unchanged.
  // Score filters and ordering keep the single query: both steps would have
  // to join the session scores aggregation, which reads the whole project.
  const { query, params } =
    select !== "count" &&
    !requiresScoresJoin &&
    limit !== undefined &&
    page !== undefined
      ? buildQuery(
          "session_data",
          select,
          buildQuery("page_sessions", { fields: ["session_id"] }),
        )
      : buildQuery("session_data", select);

  const input = {
    params: {
      ...params,
      projectId,
    },
    tags: { ...(props.tags ?? {}), projectId },
  };

  return queryClickhouse<T>({
    query,
    params: input.params,
    tags: input.tags,
    clickhouseConfigs,
    preferredClickhouseService: "EventsReadOnly",
  });
};

// Keeps only metadata filters an events_full skip index can prune on, so the
// prefilter subquery stays bounded. Any subset of the conjuncts is still a
// necessary condition for the outer filter. Returns null when none qualify.
const buildMetadataSessionPrefilter = (filter: FilterState) => {
  const prunableMetadataFilters = filter.filter(
    (item) =>
      item.type === "stringObject" &&
      findUiColumnMapping(sessionEventsCols, item.column)?.uiTableId ===
        "metadata" &&
      metadataFilterCanPruneEventsFull(item.operator, item.value),
  );
  if (prunableMetadataFilters.length === 0) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  return new FilterList(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    createFilterFromFilterState(
      prunableMetadataFilters,
      sessionEventsCols.map((column) =>
        column.uiTableId === "metadata"
          ? { ...column, queryPrefix: "m" }
          : column,
      ),
      sessionsEventsViewCols,
    ),
  ).apply();
};
