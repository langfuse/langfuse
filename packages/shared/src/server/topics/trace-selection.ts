import type { z } from "zod";
import type { PrismaClient } from "../../db";
import { eventsTableCols } from "../../eventsTable";
import type {
  TopicFacetRef,
  topicTraceSelectionCriteriaSchema,
} from "../../topics";
import { applyCommentFilters } from "../services/commentFilterService";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { CTEQueryBuilder } from "../queries/clickhouse-sql/event-query-builder";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  buildEventsObservationRowSelection,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  withoutPositionInTrace,
} from "../queries/clickhouse-sql/events-observation-row-selection";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { FilterList } from "../queries/clickhouse-sql/clickhouse-filter";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { createFilterFromFilterState } from "../queries/clickhouse-sql/factory";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { queryClickhouse } from "../repositories/clickhouse";
import type { TopicCohortTraces } from "./clickhouse";
import {
  INTERNAL_EVAL_ENVIRONMENT_PREFIX,
  PUBLIC_INTERNAL_EVAL_ENVIRONMENTS,
} from "../llm/isInternalEvalEnvironment";

type PreviewRow = {
  id: string;
  timestampMs: string | number;
  name: string;
  environment: string;
  matchedTraceCount: string | number;
};

// A summary dates from its trace's first event, and the matching observation
// can follow later in the trace. A trace that matches more than an hour after
// it starts is missed when it starts within that hour before the window's end.
export const TRACE_SPAN_MARGIN_MS = 60 * 60_000;
const NO_COHORT_TRACES = { query: "SELECT '' AS id LIMIT 0", params: {} };

/**
 * Observations in a window that meet every filter, with their trace ID; null
 * when comment filters already exclude everything. `restriction` is a further
 * condition on the events row `e`.
 */
async function matchingObservationsQuery(
  input: {
    projectId: string;
    filter: z.infer<typeof topicTraceSelectionCriteriaSchema>["filter"];
    from: Date;
    to: Date;
  },
  prisma: PrismaClient,
  preview: boolean,
  restriction?: { condition: string; params: Record<string, unknown> },
) {
  const { filterState, hasNoMatches } = await applyCommentFilters({
    projectId: input.projectId,
    prisma,
    objectType: "OBSERVATION",
    filterState: input.filter.map((filter) =>
      filter.column === "tags" ? { ...filter, column: "traceTags" } : filter,
    ),
  });
  if (hasNoMatches) return null;

  const { queryBuilder } = buildEventsObservationRowSelection({
    projectId: input.projectId,
    filter: withoutPositionInTrace(filterState)
      .filter((filter) => filter.column !== "traceName")
      .concat([
        {
          column: "startTime",
          type: "datetime",
          operator: ">=",
          value: input.from,
        },
        {
          column: "startTime",
          type: "datetime",
          operator: "<",
          value: input.to,
        },
      ]),
  });
  queryBuilder.applyFilters(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    new FilterList(
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      createFilterFromFilterState(
        filterState.filter((filter) => filter.column === "traceName"),
        [
          {
            uiTableName: "Trace Name",
            uiTableId: "traceName",
            clickhouseTableName: "events_proto",
            clickhouseSelect: "nullIf(e.trace_name, '')",
          },
        ],
        eventsTableCols,
      ),
    ),
  );
  return queryBuilder
    .selectRaw(
      "e.trace_id AS id",
      "e.start_time AS start_time",
      "e.span_id AS span_id",
      "e.event_ts AS event_ts",
      "e.environment AS environment",
      ...(preview ? ["e.trace_name AS trace_name"] : []),
    )
    .whereRaw("e.trace_id != ''")
    .whereRaw(restriction?.condition ?? "", restriction?.params)
    .buildWithParams();
}

/**
 * Subquery of traces meeting a rule filter among those with a summary of the
 * facet in the window; the summarized traces bound its set and memory.
 */
export async function summarizedTopicMatchesQuery(
  input: Parameters<typeof matchingObservationsQuery>[0] & {
    facet: TopicFacetRef;
  },
  prisma: PrismaClient,
): Promise<TopicCohortTraces> {
  const matching = await matchingObservationsQuery(
    { ...input, to: new Date(input.to.getTime() + TRACE_SPAN_MARGIN_MS) },
    prisma,
    false,
    {
      condition: `e.trace_id IN (
        SELECT trace_id
        FROM topic_facet_summaries
        WHERE project_id = {summaryProjectId: String}
          AND unit_start_time >= {summaryFrom: DateTime64(3)}
          AND unit_start_time < {summaryTo: DateTime64(3)}
          AND facet_id = {summaryFacetId: String}
          AND facet_version = {summaryFacetVersion: UInt32}
          AND unit_type = 'trace'
      )`,
      params: {
        summaryProjectId: input.projectId,
        summaryFacetId: input.facet.facetId,
        summaryFacetVersion: input.facet.version,
        summaryFrom: convertDateToClickhouseDateTime(input.from),
        summaryTo: convertDateToClickhouseDateTime(input.to),
      },
    },
  );
  return matching
    ? {
        query: `SELECT DISTINCT id FROM (${matching.query})`,
        params: matching.params,
      }
    : NO_COHORT_TRACES;
}

/**
 * IDs of traces with an observation in the window that meets every filter, as
 * a subquery; null when nothing can match.
 */
export async function topicMatchingTraceIdsQuery(
  input: Parameters<typeof matchingObservationsQuery>[0] & {
    /** Limits the read to these traces; the trace ID bloom index skips the rest. */
    traceIds?: string[];
  },
  prisma: PrismaClient,
): Promise<{ query: string; params: Record<string, unknown> } | null> {
  const matching = await matchingObservationsQuery(
    input,
    prisma,
    false,
    input.traceIds && {
      condition: "e.trace_id IN {matchTraceIds: Array(String)}",
      params: { matchTraceIds: input.traceIds },
    },
  );
  return matching
    ? {
        query: `SELECT DISTINCT id FROM (${matching.query})`,
        params: matching.params,
      }
    : null;
}

/**
 * IDs of a map's discovery-cohort traces that meet tracing and/or cross-facet topic
 * filters. The run's initial assignments bound the read, so at most every map point returns.
 */
export async function selectTopicMapMatches(
  input: {
    projectId: string;
    runId: string;
    facet: TopicFacetRef;
    timeRange: { from: Date; to: Date };
    filter: Parameters<typeof matchingObservationsQuery>[0]["filter"];
    extraTraceConditions?: {
      query: string;
      params: Record<string, unknown>;
    }[];
  },
  prisma: PrismaClient,
): Promise<string[]> {
  const { from, to } = input.timeRange;
  const extraConditions = input.extraTraceConditions ?? [];
  const extraWhere =
    extraConditions.length > 0
      ? ` AND ${extraConditions.map((condition) => condition.query).join(" AND ")}`
      : "";
  const extraParams = Object.assign(
    {},
    ...extraConditions.map((condition) => condition.params),
  );
  const mapParams = {
    mapProjectId: input.projectId,
    mapFacetId: input.facet.facetId,
    mapFacetVersion: input.facet.version,
    mapRunId: input.runId,
    mapFrom: convertDateToClickhouseDateTime(from),
    mapTo: convertDateToClickhouseDateTime(to),
    ...extraParams,
  };
  const mapCohortQuery = `SELECT DISTINCT trace_id
        FROM topic_assignments
        WHERE project_id = {mapProjectId: String}
          AND unit_start_time >= {mapFrom: DateTime64(3)}
          AND unit_start_time < {mapTo: DateTime64(3)}
          AND facet_id = {mapFacetId: String}
          AND facet_version = {mapFacetVersion: UInt32}
          AND clustering_run_id = {mapRunId: String}
          AND origin = 'initial'
          AND trace_id != ''${extraWhere}`;

  if (input.filter.length === 0) {
    const rows = await queryClickhouse<{ trace_id: string }>({
      query: mapCohortQuery,
      params: mapParams,
      preferredClickhouseService: "ReadOnly",
      tags: { projectId: input.projectId, route: "topics-map-matches" },
      clickhouseSettings: {
        max_threads: 2,
        max_execution_time: 30,
        timeout_overflow_mode: "throw",
      },
    });
    return rows.map((row) => row.trace_id);
  }

  const matching = await matchingObservationsQuery(
    {
      projectId: input.projectId,
      filter: input.filter,
      from,
      to: new Date(to.getTime() + TRACE_SPAN_MARGIN_MS),
    },
    prisma,
    false,
    {
      condition: `e.trace_id IN (${mapCohortQuery})`,
      params: mapParams,
    },
  );
  if (!matching) return [];
  const rows = await queryClickhouse<{ id: string }>({
    query: `SELECT DISTINCT id FROM (${matching.query})`,
    params: matching.params,
    preferredClickhouseService: "EventsReadOnly",
    tags: { projectId: input.projectId, route: "topics-map-matches" },
    clickhouseSettings: {
      max_threads: 2,
      max_execution_time: 30,
      timeout_overflow_mode: "throw",
    },
  });
  return rows.map((row) => row.id);
}

/** The same subquery for clustering joins, which need one even when nothing matches. */
export async function selectTopicCohortTraces(
  input: Parameters<typeof topicMatchingTraceIdsQuery>[0],
  prisma: PrismaClient,
): Promise<TopicCohortTraces> {
  return (await topicMatchingTraceIdsQuery(input, prisma)) ?? NO_COHORT_TRACES;
}

export async function countTopicCohortTraces(
  projectId: string,
  traces: TopicCohortTraces,
): Promise<number> {
  const [row] = await queryClickhouse<{ count: string }>({
    query: `SELECT count() AS count FROM (${traces.query})`,
    params: traces.params,
    preferredClickhouseService: "EventsReadOnly",
    tags: { projectId, route: "topics-cohort-count" },
    clickhouseSettings: {
      max_threads: 2,
      max_execution_time: 30,
      timeout_overflow_mode: "throw",
    },
  });
  return Number(row?.count ?? 0);
}

/** Preview up to 20 unique traces from matching observations. */
export async function selectTopicTraceRows(
  input: z.infer<typeof topicTraceSelectionCriteriaSchema> & {
    projectId: string;
  },
  prisma: PrismaClient,
): Promise<PreviewRow[]> {
  const matching = await matchingObservationsQuery(input, prisma, true);
  if (!matching) return [];
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const traces = new CTEQueryBuilder()
    .withCTE("matching_observations", {
      ...matching,
      schema: [
        "id",
        "start_time",
        "span_id",
        "event_ts",
        "environment",
        "trace_name",
      ] as const,
    })
    .from("matching_observations", "m")
    .select(
      "m.id AS id",
      "max(m.start_time) AS latest_match",
      "argMax(m.environment, tuple(m.event_ts, m.span_id, m.environment)) AS environment",
      "min(m.start_time) AS timestamp",
      "anyIf(m.trace_name, m.trace_name != '') AS name",
    )
    .groupBy("m.id")
    .havingRaw(
      "NOT startsWith(environment, {internalEnvironmentPrefix:String}) AND environment NOT IN {publicInternalEnvironments:Array(String)}",
      {
        internalEnvironmentPrefix: INTERNAL_EVAL_ENVIRONMENT_PREFIX,
        publicInternalEnvironments: [...PUBLIC_INTERNAL_EVAL_ENVIRONMENTS],
      },
    )
    .buildWithParams();
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const selection = new CTEQueryBuilder()
    .withCTE("matching_traces", {
      ...traces,
      schema: [
        "id",
        "latest_match",
        "environment",
        "name",
        "timestamp",
      ] as const,
    })
    .from("matching_traces", "t")
    .select(
      "t.id AS id",
      "toUnixTimestamp64Milli(t.timestamp) AS timestampMs",
      "count() OVER () AS matchedTraceCount",
      "t.name AS name",
      "t.environment AS environment",
    )
    .orderByColumns([
      input.sampling === "random"
        ? {
            column: "cityHash64(t.id, {samplingSeed: String})",
            direction: "ASC",
          }
        : { column: "t.latest_match", direction: "DESC" },
      { column: "t.id", direction: "ASC" },
    ]);
  selection.limit(Math.min(input.limit ?? Infinity, 20));
  const selected = selection.buildWithParams();
  return queryClickhouse<PreviewRow>({
    ...selected,
    params: { ...selected.params, samplingSeed: input.seed },
    preferredClickhouseService: "EventsReadOnly",
    tags: { projectId: input.projectId, route: "topics-trace-selection" },
    clickhouseSettings: {
      max_threads: 2,
      max_execution_time: 30,
      timeout_overflow_mode: "throw",
    },
  });
}
