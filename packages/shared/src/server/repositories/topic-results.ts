import {
  expressionBuilder,
  type Expression,
  type ExpressionBuilder,
  type SelectQueryBuilder,
  type SqlBool,
} from "kysely";
import {
  TOPIC_SUMMARY_STATES,
  type TopicSummaryState,
  topicTimeRangeSchema,
  type TopicTimeRange,
} from "../../topics";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import {
  INTERNAL_EVAL_ENVIRONMENT_PREFIX,
  PUBLIC_INTERNAL_EVAL_ENVIRONMENTS,
} from "../llm/isInternalEvalEnvironment";
import {
  excludeInternalEvalEnvironments,
  latestSummaryFilterSql,
  summarySourceKeySql,
  timeRangeParams,
  unitTimeFilterSql,
} from "../topics/clickhouse";
import { getPublishedTopicRunIds } from "../topics/postgres";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  aliasRef,
  argMaxIf,
  array,
  arrayElement,
  arrayJoin,
  count,
  grouping,
  groupingSets,
  has,
  indexOf,
  literal,
  startsWith,
  tuple,
  typedValue,
  uniqCombined,
  uniqCombinedIf,
  withoutDedup,
} from "../query-ast/extensions";
import {
  type ClickHouseDatabase,
  type TopicAssignmentsRow,
  type TopicFacetSummariesRow,
} from "../query-ast/schema";
import {
  parseClickhouseUTCDateTimeFormat,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouse,
} from "./clickhouse";

export { TOPIC_SUMMARY_STATES, type TopicSummaryState };

export const TOPIC_ASSIGNMENT_STATUSES = [
  "assigned",
  "outlier",
  "awaiting_map",
] as const;
export type TopicAssignmentStatus = (typeof TOPIC_ASSIGNMENT_STATUSES)[number];

const TOPIC_SUMMARY_PREVIEW_LENGTH = 500;

type OptionsMatch = { operator: "any of" | "none of"; values: string[] };
type DateMatch = { operator: ">" | "<" | ">=" | "<="; value: Date };

/** Conditions on current results; text matches are case-insensitive, ids match exactly. */
export type TopicResultCondition =
  | { column: "traceId" | "environment"; match: OptionsMatch }
  | { column: "timestamp" | "createdAt"; match: DateMatch }
  | {
      column: "state";
      match: { operator: "any of" | "none of"; values: TopicSummaryState[] };
    }
  | { column: "topicId"; match: OptionsMatch }
  | {
      /** Current status: an assignment status, or the summary state when it is not complete. */
      column: "assignmentStatus";
      match: {
        operator: "any of" | "none of";
        values: (TopicAssignmentStatus | TopicSummaryState)[];
      };
    }
  /** Whether the current result has a topic; unassigned includes summaries without one. */
  | { column: "assigned"; match: boolean };

export type TopicResultCursor = {
  timestamp: Date;
  traceId: string;
  facetId: string;
  /** Assignment pages only: rules each have a row per trace and facet. */
  runId?: string;
};

export type TopicResultSummaryScope = {
  ruleIds?: string[];
  executionIds?: string[];
};

export type TopicSummaryRow = {
  /** Set with `includeAssignment`; `status` is the summary state when it is not complete. */
  assignment?: {
    status: TopicSummaryState | TopicAssignmentStatus;
    topicId: string | null;
    topicVersionId: string | null;
    runId: string | null;
  };
  traceId: string;
  facetId: string;
  facetVersion: number;
  traceName: string;
  environment: string;
  timestamp: Date;
  state: TopicSummaryState;
  summary: string;
  labels: string[];
  summaryTruncated: boolean;
  createdAt: Date;
};

export type TopicAssignmentRow = {
  traceId: string;
  facetId: string;
  facetVersion: number;
  timestamp: Date;
  status: Exclude<TopicAssignmentStatus, "awaiting_map">;
  topicId: string | null;
  topicVersionId: string | null;
  runId: string | null;
  createdAt: Date;
};

class SqlParams {
  private count = 0;
  readonly values: Record<string, unknown> = {};
  add(type: string, value: unknown) {
    const name = `p${this.count++}`;
    this.values[name] = value;
    return `{${name}:${type}}`;
  }
}

const inSql = (
  expression: string,
  match: { operator: "any of" | "none of"; values: string[] },
  params: SqlParams,
) =>
  `${expression} ${match.operator === "none of" ? "NOT IN" : "IN"} ${params.add("Array(String)", match.values)}`;

const dateSql = (expression: string, match: DateMatch, params: SqlParams) =>
  `${expression} ${match.operator} ${params.add("DateTime64(3, 'UTC')", convertDateToClickhouseDateTime(match.value))}`;

/** Conditions on the summary row; they filter inside `summaries`. */
function summaryConditionSql(
  condition: TopicResultCondition,
  params: SqlParams,
  kind: "summaries" | "assignments",
) {
  switch (condition.column) {
    case "traceId":
      return inSql("trace_id", condition.match, params);
    case "environment":
      return inSql("environment", condition.match, params);
    case "timestamp":
      return dateSql("unit_start_time", condition.match, params);
    case "createdAt":
      return kind === "summaries"
        ? dateSql("created_at", condition.match, params)
        : null;
    case "state":
      return inSql("toString(processing_state)", condition.match, params);
    case "topicId":
    case "assignmentStatus":
    case "assigned":
      return null;
  }
}

/**
 * Conditions on the resolved assignment; they filter `current`. For summary rows
 * (`acrossMaps`), a topic matches if any rule's map assigned it, and statuses
 * apply to the trace's best result across maps.
 */
function assignmentConditionSql(
  condition: TopicResultCondition,
  params: SqlParams,
  acrossMaps = false,
) {
  switch (condition.column) {
    case "topicId": {
      const topicIds = params.add("Array(String)", condition.match.values);
      const matches = acrossMaps
        ? `hasAny(key_topic_stable_ids, ${topicIds})`
        : `(topic_status = 'assigned' AND topic_stable_id IN ${topicIds})`;
      return condition.match.operator === "none of"
        ? `NOT ${matches}`
        : matches;
    }
    case "assignmentStatus":
      return inSql("topic_status", condition.match, params);
    case "assigned":
      return condition.match
        ? "topic_status = 'assigned'"
        : "topic_status != 'assigned'";
    case "createdAt":
      return acrossMaps
        ? null
        : dateSql("assignment_created_at", condition.match, params);
    case "traceId":
    case "environment":
    case "timestamp":
    case "state":
      return null;
  }
}

/**
 * `summaries`: one row per trace and facet, the newest facet version's newest
 * summary. `current` adds each published map's assignment only when it was made
 * for exactly that summary, so rules sharing a facet give one row per map.
 * Mirrors `resolveTopicResult`.
 */
function currentResultsSql(
  summaryConditions: string[],
  traceIdConditions: string[],
) {
  const summaryScopeSql = `unit_type = 'trace' AND facet_id IN {facetIds:Array(String)}`;
  const assignmentScopeSql = `trace_id != '' AND facet_id IN {facetIds:Array(String)}`;
  const and = (conditions: string[]) =>
    conditions.map((sql) => `AND ${sql}`).join(" ");
  const latestScopeSql = [summaryScopeSql, ...traceIdConditions].join(" AND ");
  return `
  summaries AS (
    SELECT trace_id, facet_id, facet_version, unit_start_time, created_at AS summary_created_at,
      processing_state, summary, labels, trace_name, environment
    FROM topic_facet_summaries
    WHERE project_id = {projectId:String} AND ${unitTimeFilterSql} AND ${summaryScopeSql}
      AND NOT startsWith(environment, {internalEnvironmentPrefix:String})
      AND environment NOT IN {publicInternalEnvironments:Array(String)}
      ${and(summaryConditions)}
      AND ${latestSummaryFilterSql(latestScopeSql, summarySourceKeySql)}
    -- The latest-summary filter leaves one version per trace and facet; this
    -- only drops not-yet-merged duplicates, so no ordering is needed.
    LIMIT 1 BY facet_id, trace_id
  ),
  assignments AS (
    SELECT trace_id AS a_trace_id, facet_id AS a_facet_id,
      facet_version AS a_facet_version, unit_start_time AS a_unit_start_time,
      summary_processed_at AS a_summary_processed_at, topic_stable_id AS a_topic_stable_id,
      topic_id AS a_topic_id, clustering_run_id AS a_run_id,
      created_at AS a_created_at
    FROM topic_assignments
    WHERE project_id = {projectId:String} AND ${unitTimeFilterSql} AND ${assignmentScopeSql}
      AND clustering_run_id IN {publishedRunIds:Array(String)}
      ${and(traceIdConditions)}
    ORDER BY facet_version DESC, created_at DESC, origin DESC
    LIMIT 1 BY a_facet_id, a_run_id, a_trace_id
  ),
  current AS (
    SELECT trace_id, facet_id, facet_version, unit_start_time, summary_created_at,
      processing_state, summary, labels, trace_name, environment,
      processing_state = 'complete' AND a_trace_id != ''
        AND a_facet_version = facet_version AND a_unit_start_time = unit_start_time
        AND a_summary_processed_at = summary_created_at AS matched,
      if(matched, a_topic_stable_id, '') AS topic_stable_id,
      if(matched, a_topic_id, '') AS topic_id,
      if(matched, a_run_id, '') AS clustering_run_id,
      a_created_at AS assignment_created_at,
      multiIf(
        processing_state != 'complete', toString(processing_state),
        NOT matched, 'awaiting_map',
        topic_stable_id != '', 'assigned',
        'outlier'
      ) AS topic_status
    FROM summaries
    LEFT JOIN assignments ON a_trace_id = trace_id AND a_facet_id = facet_id
  )`;
}

/**
 * Selects the batch's candidate rows. A summary row is one per trace and facet: filters
 * see every map's assignment, and the row shows the best one (a filtered topic, then
 * assigned, outlier, newest).
 */
function resolveRowsSql(args: {
  input: { conditions: TopicResultCondition[]; select: string };
  params: SqlParams;
  source: "summaries" | "current";
  perRun: boolean;
  inCandidates: string;
  assignmentConditions: string[];
}) {
  const conditionSql = args.assignmentConditions
    .map((sql) => `AND ${sql}`)
    .join(" ");
  if (args.perRun || args.source === "summaries")
    return `SELECT ${args.input.select} FROM ${args.source} WHERE ${args.inCandidates} ${conditionSql}`;
  const positiveTopics = args.input.conditions.flatMap((condition) =>
    condition.column === "topicId" && condition.match.operator === "any of"
      ? [args.params.add("Array(String)", condition.match.values)]
      : [],
  );
  // Continues the WITH clause of `currentResultsSql`.
  return `, ranked AS (
      SELECT *,
        groupArrayIf(topic_stable_id, topic_status = 'assigned') OVER (PARTITION BY facet_id, trace_id) AS key_topic_stable_ids,
        row_number() OVER (PARTITION BY facet_id, trace_id ORDER BY
          ${positiveTopics.map((ids) => `(topic_status = 'assigned' AND topic_stable_id IN ${ids}) DESC, `).join("")}matched DESC,
          topic_status = 'assigned' DESC, assignment_created_at DESC) AS key_rank
      FROM current WHERE ${args.inCandidates}
    )
    SELECT ${args.input.select} FROM ranked WHERE key_rank = 1 ${conditionSql}`;
}

type ListInput = {
  projectId: string;
  window: TopicTimeRange;
  facetIds: string[];
  conditions: TopicResultCondition[];
  orderBy: "timestamp.desc" | "timestamp.asc";
  limit: number;
  cursor?: TopicResultCursor;
  /** Summary rows also carry their current assignment. */
  includeAssignment?: boolean;
  /** Candidate rows per batch and batches per page; defaults bound the work of one page. */
  scan?: { batchSize: number; maxBatches: number };
  /** Runs whose assignments count; defaults to each facet's published run. */
  publishedRunIds?: string[];
  /** Optional map ownership scope for summary reads (live rules or snapshots). */
  summaryScope?: TopicResultSummaryScope;
  /**
   * Trace-level ClickHouse predicates (e.g. cross-facet topic semi-joins) pushed
   * into candidate selection so selective filters fill the first page directly.
   */
  candidateTraceFilters?: {
    query: string;
    params: Record<string, unknown>;
  }[];
  /**
   * Trace IDs a batch may keep, as a subquery over the batch's traces and source times;
   * null keeps none. Applied after candidates, so selective filters can return short pages.
   */
  traceFilter?: (batch: {
    from: Date;
    to: Date;
    traceIds: string[];
  }) => Promise<{ query: string; params: Record<string, unknown> } | null>;
};

const MAX_CANDIDATE_BATCHES = 10;
const MAX_CANDIDATE_BATCHES_WITH_EXTRA_FILTERS = 3;
// Same guards as the observations v2 scan: replica reads, a request deadline,
// read-in-order without buffering, and cancellation when the client goes away.
const READ_OPTIONS = {
  preferredClickhouseService: "ReadOnly",
  clickhouseConfigs: { request_timeout: 10_000 },
  clickhouseSettings: {
    read_in_order_use_buffering: 0,
    cancel_http_readonly_queries_on_client_close: 1,
  },
} as const;
const CANDIDATE_EXTRA_FILTER_READ_OPTIONS = {
  preferredClickhouseService: "ReadOnly",
  clickhouseConfigs: { request_timeout: 15_000 },
  clickhouseSettings: {
    ...READ_OPTIONS.clickhouseSettings,
    max_threads: 2,
    max_execution_time: 10,
    timeout_overflow_mode: "throw",
  },
} as const;
const TRACE_FILTER_TIMEOUT_SECONDS = 10;
// A trace filter scans events, so its resolve reads stay off the primary with bounded CPU.
const TRACE_FILTER_READ_OPTIONS = {
  preferredClickhouseService: "EventsReadOnly",
  // The client must outlast the server limit for the timeout to be reported as one.
  clickhouseConfigs: {
    request_timeout: (TRACE_FILTER_TIMEOUT_SECONDS + 15) * 1000,
  },
  clickhouseSettings: {
    ...READ_OPTIONS.clickhouseSettings,
    max_threads: 2,
    max_execution_time: TRACE_FILTER_TIMEOUT_SECONDS,
    timeout_overflow_mode: "throw",
  },
} as const;

type CandidateRow = {
  facet_id: string;
  trace_id: string;
  unit_start_time: string;
  run_id?: string;
};

function summaryProvenanceSql(
  scope: TopicResultSummaryScope,
  runIds: string[],
  timeSql: string,
  params: SqlParams,
) {
  const clauses: string[] = [];
  if (scope.ruleIds && scope.ruleIds.length > 0)
    clauses.push(
      `hasAny(rule_ids, ${params.add("Array(String)", scope.ruleIds)})`,
    );
  if (scope.executionIds && scope.executionIds.length > 0)
    clauses.push(
      `execution_id IN ${params.add("Array(String)", scope.executionIds)}`,
    );
  // Covers fit samples beyond `rule_ids`, and online traces a snapshot re-summarized with empty `rule_ids`.
  if (runIds.length > 0)
    clauses.push(
      `(facet_id, trace_id) IN (SELECT facet_id, trace_id FROM topic_assignments WHERE project_id = {projectId:String} AND ${timeSql} AND trace_id != '' AND facet_id IN {facetIds:Array(String)} AND clustering_run_id IN ${params.add("Array(String)", runIds)})`,
    );
  return clauses.length > 0 ? `(${clauses.join(" OR ")})` : "0 = 1";
}

/**
 * Picks candidates from the table that can satisfy the filter: assignments
 * when the filter needs an assignment (or rows are assignments), otherwise
 * summaries. Ordering by the summaries' hour key prefix lets ClickHouse read in
 * order and stop after one batch, instead of scanning the whole window. Assignment
 * candidates cannot, as run and topic precede the hour; they sort the published
 * runs' rows, which nightly refits keep to about a day of online placements.
 */
function candidateQuery(
  input: ListInput & { kind: "summaries" | "assignments" },
  batchSize: number,
  cursor: TopicResultCursor | undefined,
  publishedRunIds: string[],
) {
  const params = new SqlParams();
  const conditions: string[] = [];
  const topicIdIn = input.conditions.find(
    (
      condition,
    ): condition is Extract<TopicResultCondition, { column: "topicId" }> =>
      condition.column === "topicId" && condition.match.operator === "any of",
  );
  const statusMatch = input.conditions.find(
    (
      condition,
    ): condition is Extract<
      TopicResultCondition,
      { column: "assignmentStatus" }
    > => condition.column === "assignmentStatus",
  )?.match;
  // Only positive selections of assignment statuses can narrow candidates.
  const statuses =
    statusMatch?.operator === "any of" &&
    statusMatch.values.every(
      (status) =>
        status === "assigned" ||
        status === "outlier" ||
        status === "awaiting_map",
    )
      ? statusMatch.values
      : undefined;
  const assignedOnly = input.conditions.some(
    (condition) => condition.column === "assigned" && condition.match,
  );
  const fromAssignments =
    input.kind === "assignments" ||
    topicIdIn !== undefined ||
    assignedOnly ||
    (statuses !== undefined &&
      statuses.every((status) => status !== "awaiting_map"));
  // Trace id lookups on summaries use the trace_id bloom filter; the resolve step applies the rest.
  const byTraceIds =
    !fromAssignments &&
    input.conditions.some(
      (condition) =>
        condition.column === "traceId" && condition.match.operator === "any of",
    );

  for (const condition of input.conditions) {
    if (condition.column === "traceId" || condition.column === "timestamp")
      conditions.push(
        summaryConditionSql(condition, params, input.kind) as string,
      );
    else if (condition.column === "createdAt" && input.kind === "assignments")
      conditions.push(dateSql("created_at", condition.match, params));
    else if (byTraceIds) continue;
    else if (condition.column === "environment" || !fromAssignments) {
      const sql = summaryConditionSql(condition, params, input.kind);
      if (sql) conditions.push(sql);
    }
  }
  if (fromAssignments) {
    conditions.push(unitTimeFilterSql);
    conditions.push(
      `clustering_run_id IN ${params.add("Array(String)", publishedRunIds)}`,
    );
    if (topicIdIn)
      conditions.push(
        `topic_stable_id IN ${params.add("Array(String)", topicIdIn.match.values)}`,
      );
    else if (assignedOnly) conditions.push("topic_stable_id != ''");
    else if (statuses?.length === 1)
      conditions.push(
        statuses[0] === "assigned"
          ? "topic_stable_id != ''"
          : "topic_stable_id = ''",
      );
  } else {
    conditions.push("unit_type = 'trace'", unitTimeFilterSql);
    if (input.summaryScope)
      conditions.push(
        summaryProvenanceSql(
          input.summaryScope,
          publishedRunIds,
          unitTimeFilterSql,
          params,
        ),
      );
    // Every assignment status needs a complete summary.
    if (statuses && !byTraceIds)
      conditions.push("processing_state = 'complete'");
  }
  if (!byTraceIds)
    conditions.push(
      "NOT startsWith(environment, {internalEnvironmentPrefix:String})",
      "environment NOT IN {publicInternalEnvironments:Array(String)}",
    );
  const extraParams: Record<string, unknown> = {};
  for (const extra of input.candidateTraceFilters ?? []) {
    conditions.push(extra.query);
    Object.assign(extraParams, extra.params);
  }
  const descending = input.orderBy === "timestamp.desc";
  // Assignment pages hold a row per map, so their keys include the run.
  const perRun = input.kind === "assignments";
  if (cursor)
    conditions.push(
      `(unit_start_time, trace_id, facet_id${perRun && cursor.runId !== undefined ? ", clustering_run_id" : ""}) ${descending ? "<" : ">"} (${params.add("DateTime64(3, 'UTC')", convertDateToClickhouseDateTime(cursor.timestamp))}, ${params.add("String", cursor.traceId)}, ${params.add("String", cursor.facetId)}${perRun && cursor.runId !== undefined ? `, ${params.add("String", cursor.runId)}` : ""})`,
    );
  const direction = descending ? "DESC" : "ASC";
  return {
    query: `SELECT facet_id, trace_id, unit_start_time${perRun ? ", clustering_run_id AS run_id" : ""}
      FROM ${fromAssignments ? "topic_assignments" : "topic_facet_summaries"}
      WHERE project_id = {projectId:String}
        AND facet_id IN {facetIds:Array(String)}
        AND ${conditions.join(" AND ")}
      ORDER BY ${byTraceIds ? "" : `toStartOfHour(unit_start_time) ${direction}, `}unit_start_time ${direction},
        trace_id ${direction}, facet_id ${direction}${perRun ? `, clustering_run_id ${direction}` : ""}
      LIMIT {batchSize:UInt32}`,
    params: { ...params.values, ...extraParams, batchSize },
  };
}

/**
 * Pages current results of one row per trace and facet (and map, for
 * assignments), ordered by the trace's source time. Each batch takes candidate rows in order, then resolves the
 * current result of only those keys, so a page costs about its candidates
 * rather than the window. When the batch budget runs out before the page is
 * full, the page is returned short with a cursor to continue.
 */
async function listCurrentRows<T extends CandidateRow>(
  input: ListInput & {
    kind: "summaries" | "assignments";
    select: string;
    extraParams?: Record<string, unknown>;
  },
): Promise<{ rows: T[]; next?: TopicResultCursor }> {
  if (input.facetIds.length === 0) return { rows: [] };
  const batchSize =
    input.scan?.batchSize ?? Math.min(1000, Math.max(200, input.limit * 4));
  const hasCandidateTraceFilters =
    (input.candidateTraceFilters?.length ?? 0) > 0;
  const maxBatches =
    input.scan?.maxBatches ??
    (hasCandidateTraceFilters
      ? MAX_CANDIDATE_BATCHES_WITH_EXTRA_FILTERS
      : MAX_CANDIDATE_BATCHES);
  const publishedRunIds =
    input.publishedRunIds ??
    (await getPublishedTopicRunIds(input.projectId, input.facetIds));
  if (input.kind === "assignments" && publishedRunIds.length === 0)
    return { rows: [] };
  const baseParams = {
    projectId: input.projectId,
    facetIds: input.facetIds,
    publishedRunIds,
    internalEnvironmentPrefix: INTERNAL_EVAL_ENVIRONMENT_PREFIX,
    publicInternalEnvironments: [...PUBLIC_INTERNAL_EVAL_ENVIRONMENTS],
  };
  const tags = { route: `topics-${input.kind}`, projectId: input.projectId };
  const direction = input.orderBy === "timestamp.asc" ? "ASC" : "DESC";
  const rows: T[] = [];
  let cursor = input.cursor;

  for (let batch = 0; batch < maxBatches; batch++) {
    const candidates = candidateQuery(
      input,
      batchSize,
      cursor,
      publishedRunIds,
    );
    const found = await queryClickhouse<CandidateRow>({
      ...(hasCandidateTraceFilters
        ? CANDIDATE_EXTRA_FILTER_READ_OPTIONS
        : READ_OPTIONS),
      query: candidates.query,
      params: {
        ...baseParams,
        ...candidates.params,
        ...timeRangeParams(input.window),
      },
      tags: { ...tags, route: `${tags.route}-candidates` },
    });
    if (found.length === 0) return { rows };

    const times = found.map((row) =>
      parseClickhouseUTCDateTimeFormat(row.unit_start_time).getTime(),
    );
    const params = new SqlParams();
    const summaryConditions = input.conditions.flatMap(
      (condition) => summaryConditionSql(condition, params, input.kind) ?? [],
    );
    const traceFilter = await input.traceFilter?.({
      from: new Date(Math.min(...times)),
      to: new Date(Math.max(...times) + 1),
      traceIds: [...new Set(found.map((row) => row.trace_id))],
    });
    const traceIds = params.add("Array(String)", [
      ...new Set(found.map((row) => row.trace_id)),
    ]);
    const perRun = input.kind === "assignments";
    const assignmentConditions = input.conditions.flatMap(
      (condition) => assignmentConditionSql(condition, params, !perRun) ?? [],
    );
    if (perRun)
      assignmentConditions.push("topic_status IN ('assigned', 'outlier')");
    const source =
      input.kind === "summaries" &&
      assignmentConditions.length === 0 &&
      !input.includeAssignment
        ? "summaries"
        : "current";
    // On the resolved rows, so the summary reads keep their trace ID projection.
    if (traceFilter === null) assignmentConditions.push("0 = 1");
    else if (traceFilter)
      assignmentConditions.push(`trace_id IN (${traceFilter.query})`);
    const candidateTuples = `arrayZip(${params.add(
      "Array(String)",
      found.map((row) => row.facet_id),
    )}, ${params.add(
      "Array(String)",
      found.map((row) => row.trace_id),
    )}, ${params.add(
      "Array(DateTime64(3, 'UTC'))",
      found.map((row) => row.unit_start_time),
    )}${
      perRun
        ? `, ${params.add(
            "Array(String)",
            found.map((row) => row.run_id ?? ""),
          )}`
        : ""
    })`;
    const inCandidates = `has(${candidateTuples}, (facet_id, trace_id, unit_start_time${perRun ? ", clustering_run_id" : ""}))`;
    const orderSql = `ORDER BY unit_start_time ${direction}, trace_id ${direction}, facet_id ${direction}${perRun ? `, clustering_run_id ${direction}` : ""}`;
    const resolved = await queryClickhouse<T>({
      ...(traceFilter ? TRACE_FILTER_READ_OPTIONS : READ_OPTIONS),
      query: `WITH ${currentResultsSql(summaryConditions, [`trace_id IN ${traceIds}`])}
        ${resolveRowsSql({ input, params, source, perRun, inCandidates, assignmentConditions })}
        ${orderSql}`,
      params: {
        ...traceFilter?.params,
        ...baseParams,
        ...params.values,
        ...input.extraParams,
        // The candidates' own time span; the latest-summary filter widens it by 2 days.
        ...timeRangeParams({
          from: new Date(Math.min(...times)),
          to: new Date(Math.max(...times) + 1),
        }),
      },
      tags,
    });
    for (const row of resolved) {
      rows.push(row);
      if (rows.length === input.limit)
        return {
          rows,
          next: {
            timestamp: parseClickhouseUTCDateTimeFormat(row.unit_start_time),
            traceId: row.trace_id,
            facetId: row.facet_id,
            ...(perRun
              ? {
                  runId: (row as { clustering_run_id?: string })
                    .clustering_run_id,
                }
              : {}),
          },
        };
    }
    if (found.length < batchSize) return { rows };
    const last = found[found.length - 1];
    cursor = {
      timestamp: parseClickhouseUTCDateTimeFormat(last.unit_start_time),
      traceId: last.trace_id,
      facetId: last.facet_id,
      ...(perRun ? { runId: last.run_id } : {}),
    };
  }
  return { rows, next: cursor };
}

/** Lists each trace's current summary per facet. Older facet versions stay current until re-summarized. */
export async function listCurrentTopicSummaries(
  input: ListInput & { truncateSummaries: boolean },
): Promise<{ rows: TopicSummaryRow[]; next?: TopicResultCursor }> {
  const assignmentSelect = input.includeAssignment
    ? ", topic_status, topic_stable_id, topic_id, clustering_run_id"
    : "";
  const { rows, next } = await listCurrentRows<{
    trace_id: string;
    facet_id: string;
    facet_version: number;
    unit_start_time: string;
    trace_name: string;
    environment: string;
    state: TopicSummaryState;
    summary_text: string;
    labels?: string[];
    summary_truncated: number;
    summary_created_at: string;
    topic_status?: string;
    topic_stable_id?: string;
    topic_id?: string;
    clustering_run_id?: string;
  }>({
    ...input,
    kind: "summaries",
    select: `trace_id, facet_id, facet_version, unit_start_time, trace_name, environment,
      toString(processing_state) AS state,
      {truncate:Bool} AND lengthUTF8(summary) > {previewLength:UInt32} AS summary_truncated,
      if({truncate:Bool}, leftUTF8(summary, {previewLength:UInt32}), summary) AS summary_text,
      labels,
      summary_created_at${assignmentSelect}`,
    extraParams: {
      truncate: input.truncateSummaries,
      previewLength: TOPIC_SUMMARY_PREVIEW_LENGTH,
    },
  });
  return {
    rows: rows.map((row) => ({
      traceId: row.trace_id,
      facetId: row.facet_id,
      facetVersion: Number(row.facet_version),
      traceName: row.trace_name,
      environment: row.environment,
      timestamp: parseClickhouseUTCDateTimeFormat(row.unit_start_time),
      state: row.state,
      summary: row.summary_text,
      labels: row.labels ?? [],
      summaryTruncated: Boolean(Number(row.summary_truncated)),
      createdAt: parseClickhouseUTCDateTimeFormat(row.summary_created_at),
      ...(input.includeAssignment
        ? {
            assignment: {
              status: row.topic_status as
                | TopicSummaryState
                | TopicAssignmentStatus,
              topicId: row.topic_stable_id || null,
              topicVersionId: row.topic_id || null,
              runId: row.clustering_run_id || null,
            },
          }
        : {}),
    })),
    next,
  };
}

/** Lists each trace's current assignment per facet and map: assigned or outlier. */
export async function listCurrentTopicAssignments(
  input: ListInput,
): Promise<{ rows: TopicAssignmentRow[]; next?: TopicResultCursor }> {
  const { rows, next } = await listCurrentRows<{
    trace_id: string;
    facet_id: string;
    facet_version: number;
    unit_start_time: string;
    topic_status: TopicAssignmentRow["status"];
    topic_stable_id: string;
    topic_id: string;
    clustering_run_id: string;
    assignment_created_at: string;
  }>({
    ...input,
    kind: "assignments",
    select: `trace_id, facet_id, facet_version, unit_start_time, topic_status,
      topic_stable_id, topic_id, clustering_run_id, assignment_created_at`,
  });
  return {
    rows: rows.map((row) => ({
      traceId: row.trace_id,
      facetId: row.facet_id,
      facetVersion: Number(row.facet_version),
      timestamp: parseClickhouseUTCDateTimeFormat(row.unit_start_time),
      status: row.topic_status,
      topicId: row.topic_stable_id || null,
      topicVersionId: row.topic_id || null,
      runId: row.clustering_run_id || null,
      createdAt: parseClickhouseUTCDateTimeFormat(row.assignment_created_at),
    })),
    next,
  };
}

export type TopicResultCounts = {
  facetId: string;
  /** Traces with a summary in the window. */
  total: number;
  /** Traces with a complete summary of the facet's current version. */
  usable: number;
  /** Traces with a complete summary but no assignment of a completed run. */
  awaiting: number;
  assigned: number;
  outliers: number;
  notApplicable: number;
  insufficientInput: number;
  emptyInput: number;
  inputTooLarge: number;
  topics: { topicId: string; count: number }[];
};

/**
 * The columns of one count relation that {@link countScope} filters on;
 * `isTrace` is that relation's trace-level predicate.
 */
type CountScopeColumns = {
  unitStartTime: Expression<Date>;
  isTrace: Expression<SqlBool>;
  facetId: Expression<string>;
  environment: Expression<string>;
};

/**
 * The project's trace-level rows of `facetIds` in the window, outside
 * internal eval environments, as a `$call` step over `topic_facet_summaries`
 * or `topic_assignments`:
 *
 *     WHERE unit_start_time >= {from} AND unit_start_time < {to}
 *       AND <isTrace> AND facet_id IN {facetIds}
 *       AND NOT startsWith(environment, 'langfuse')
 *       AND environment NOT IN ('llm-as-a-judge', 'topics-internal')
 */
function countScope<DB, TB extends keyof DB>(
  columns: (eb: ExpressionBuilder<DB, TB>) => CountScopeColumns,
  window: TopicTimeRange,
  facetIds: string[],
) {
  return <O>(
    qb: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<DB, TB, O> => {
    const eb = expressionBuilder(qb);
    const column = columns(eb);
    return qb
      .where(eb(column.unitStartTime, ">=", window.from))
      .where(eb(column.unitStartTime, "<", window.to))
      .where(column.isTrace)
      .where(eb(column.facetId, "in", facetIds))
      .$call(excludeInternalEvalEnvironments(() => column.environment));
  };
}

/** {@link countScope} columns of `topic_assignments`; trace-level rows carry a `trace_id`. */
function assignmentScopeColumns(
  eb: ExpressionBuilder<{ a: TopicAssignmentsRow }, "a">,
): CountScopeColumns {
  return {
    unitStartTime: eb.ref("a.unit_start_time"),
    isTrace: eb("a.trace_id", "!=", literal("")),
    facetId: eb.ref("a.facet_id"),
    environment: eb.ref("a.environment"),
  };
}

/**
 * The summary belongs to the ARRAY JOIN's `rule_id`: listed in `rule_ids`,
 * or assigned to it by one of `runIds`. Fit samples and snapshot
 * re-summaries can lack the rule in `rule_ids`; assigned to its run, they
 * count as `assignedAny` does.
 *
 *     has(s.rule_ids, rule_id) OR (s.facet_id, s.unit_hash, rule_id) IN
 *       (SELECT a.facet_id, a.unit_hash, a.rule_id FROM topic_assignments AS a
 *         WHERE … AND a.clustering_run_id IN {runIds})
 */
function inScopedRule(
  eb: ExpressionBuilder<
    ClickHouseDatabase & { s: TopicFacetSummariesRow },
    "s"
  >,
  window: TopicTimeRange,
  facetIds: string[],
  runIds: string[],
): Expression<SqlBool> {
  return eb.or([
    has(eb.ref("s.rule_ids"), aliasRef<string>("rule_id")),
    eb(
      eb.refTuple("s.facet_id", "s.unit_hash", aliasRef<string>("rule_id")),
      "in",
      eb
        .selectFrom("topic_assignments as a")
        .$call(
          withoutDedup(
            ["topic_assignments"],
            "IN membership: any stored version of the assignment answers it",
          ),
        )
        .select(["a.facet_id", "a.unit_hash", "a.rule_id"])
        .$call(countScope(assignmentScopeColumns, window, facetIds))
        .where("a.clustering_run_id", "in", runIds)
        .$asTuple("facet_id", "unit_hash", "rule_id"),
    ),
  ]);
}

/**
 * The current version of the row's facet, looked up in `versionByFacet`.
 * ClickHouse gets the map as two parallel arrays, facet ids and their
 * versions: `indexOf` finds the facet's position in the ids, the subscript
 * reads the version at that position.
 *
 *     {versions:Array(UInt32)}[indexOf({facetIds:Array(String)}, s.facet_id)]
 *
 * A facet missing from the map gets index 0 and so version 0; no row reaches
 * that, as {@link summaryCountsQuery} keeps only `facet_id IN {facetIds}`.
 */
function currentFacetVersion(
  versionByFacet: Map<string, number>,
  facetId: Expression<string>,
): Expression<number> {
  return arrayElement(
    typedValue<number[]>([...versionByFacet.values()], "Array(UInt32)"),
    indexOf(
      typedValue<string[]>([...versionByFacet.keys()], "Array(String)"),
      facetId,
    ),
  );
}

/**
 * Distinct traces per facet of `versionByFacet` and summary state; `usable`
 * counts complete summaries of the facet's version there. With `scope`, one
 * row per facet and rule:
 *
 *     SELECT facet_id, rule_id, uniqCombined(unit_hash) AS total, …
 *     FROM topic_facet_summaries ARRAY JOIN {ruleIds} AS rule_id
 *     WHERE … AND (has(rule_ids, rule_id)
 *       OR (facet_id, unit_hash, rule_id) IN (SELECT … FROM topic_assignments
 *         WHERE … AND clustering_run_id IN {runIds}))
 *     GROUP BY facet_id, rule_id
 */
function summaryCountsQuery(args: {
  window: TopicTimeRange;
  versionByFacet: Map<string, number>;
  scope?: { ruleIds: string[]; runIds: string[] };
}) {
  const { window, versionByFacet, scope } = args;
  const facetIds = [...versionByFacet.keys()];
  const state = (
    eb: ExpressionBuilder<{ s: TopicFacetSummariesRow }, "s">,
    value: TopicSummaryState,
  ) => eb("s.processing_state", "=", literal(value));
  return getClickhouseKysely()
    .selectFrom("topic_facet_summaries as s")
    .$call(
      withoutDedup(
        ["topic_facet_summaries"],
        "approximate distinct-unit counts that do not resolve a re-summarized unit to its current version",
      ),
    )
    .$if(scope !== undefined, (qb) =>
      qb.$call(
        arrayJoin(() => ({
          rule_id: typedValue<string[]>(scope!.ruleIds, "Array(String)"),
        })),
      ),
    )
    .select("s.facet_id as facet_id")
    .$if(scope !== undefined, (qb) =>
      qb.select(aliasRef<string>("rule_id").as("rule_id")),
    )
    .select((eb) => [
      uniqCombined(eb.ref("s.unit_hash")).as("total"),
      uniqCombinedIf(eb.ref("s.unit_hash"), state(eb, "complete")).as(
        "complete",
      ),
      uniqCombinedIf(
        eb.ref("s.unit_hash"),
        eb.and([
          state(eb, "complete"),
          eb(
            "s.facet_version",
            "=",
            currentFacetVersion(versionByFacet, eb.ref("s.facet_id")),
          ),
        ]),
      ).as("usable"),
      uniqCombinedIf(eb.ref("s.unit_hash"), state(eb, "not_applicable")).as(
        "not_applicable",
      ),
      uniqCombinedIf(eb.ref("s.unit_hash"), state(eb, "insufficient_input")).as(
        "insufficient_input",
      ),
      uniqCombinedIf(eb.ref("s.unit_hash"), state(eb, "empty_input")).as(
        "empty_input",
      ),
      uniqCombinedIf(eb.ref("s.unit_hash"), state(eb, "input_too_large")).as(
        "input_too_large",
      ),
    ])
    .$call(
      countScope(
        (eb) => ({
          unitStartTime: eb.ref("s.unit_start_time"),
          isTrace: eb("s.unit_type", "=", literal("trace")),
          facetId: eb.ref("s.facet_id"),
          environment: eb.ref("s.environment"),
        }),
        window,
        facetIds,
      ),
    )
    .$if(scope !== undefined, (qb) =>
      qb.where((eb) => inScopedRule(eb, window, facetIds, scope!.runIds)),
    )
    .groupBy("s.facet_id")
    .$if(scope !== undefined, (qb) => qb.groupBy(aliasRef("rule_id")));
}

/**
 * Distinct traces per facet, run and topic (`is_facet_total = 0`, `''` for
 * outliers) and per facet and run (`is_facet_total = 1`, `assigned` = with
 * a topic):
 *
 *     GROUP BY GROUPING SETS ((facet_id, clustering_run_id, topic_stable_id),
 *       (facet_id, clustering_run_id))
 */
function assignmentCountsQuery(args: {
  window: TopicTimeRange;
  facetIds: string[];
  runIds: string[];
}) {
  return (
    getClickhouseKysely()
      .selectFrom("topic_assignments as a")
      .$call(
        withoutDedup(
          ["topic_assignments"],
          "approximate distinct-unit counts that do not resolve a re-summarized unit to its current version",
        ),
      )
      .select((eb) => [
        "a.facet_id as facet_id",
        "a.clustering_run_id as clustering_run_id",
        "a.topic_stable_id as topic_stable_id",
        grouping(eb.ref("a.topic_stable_id")).as("is_facet_total"),
        uniqCombined(eb.ref("a.unit_hash")).as("count"),
        uniqCombinedIf(
          eb.ref("a.unit_hash"),
          eb("a.topic_stable_id", "!=", literal("")),
        ).as("assigned"),
      ])
      .$call(countScope(assignmentScopeColumns, args.window, args.facetIds))
      // Redundant beside the `IN` below, which never holds `''`.
      .where("a.clustering_run_id", "!=", literal(""))
      .where("a.clustering_run_id", "in", args.runIds)
      .groupBy((eb) => [
        groupingSets([
          [
            eb.ref("a.facet_id"),
            eb.ref("a.clustering_run_id"),
            eb.ref("a.topic_stable_id"),
          ],
          [eb.ref("a.facet_id"), eb.ref("a.clustering_run_id")],
        ]),
      ])
  );
}

/**
 * Distinct trace counts per facet and topic in the window, approximated with
 * uniqCombined over `unit_hash` (not the wider `trace_id`) so memory stays flat
 * for any project size. Assignments count
 * only from each facet's published run (initial and online); unlike the
 * per-trace reader, a re-summarized trace is not resolved to its current result.
 */
export async function getTopicResultCounts(input: {
  projectId: string;
  window: TopicTimeRange;
  facets: {
    facetId: string;
    version: number | null;
    runId: string | null;
    /** Optional live rule ID to scope shared summary counts via `rule_ids`. */
    ruleId?: string | null;
    /** Skip reading shared `topic_facet_summaries` (e.g. frozen snapshots). */
    skipSummaryCounts?: boolean;
  }[];
}): Promise<TopicResultCounts[]> {
  if (input.facets.length === 0) return [];
  const allFacetIds = [...new Set(input.facets.map(({ facetId }) => facetId))];
  const window = topicTimeRangeSchema.parse(input.window);
  const readOptions = {
    ...READ_OPTIONS,
    projectId: input.projectId,
    tags: { route: "topics-counts" },
  };

  const unscopedByFacet = new Map<string, number>();
  const scopedByFacet = new Map<string, number>();
  const scopedRuleIds = new Set<string>();
  const scopedRunIds = new Set<string>();
  const runIds = new Set<string>();
  for (const entry of input.facets) {
    if (entry.runId) runIds.add(entry.runId);
    if (entry.skipSummaryCounts) continue;
    if (entry.ruleId) {
      scopedRuleIds.add(entry.ruleId);
      if (entry.runId) scopedRunIds.add(entry.runId);
      if (!scopedByFacet.has(entry.facetId))
        scopedByFacet.set(entry.facetId, entry.version ?? 0);
    } else if (!unscopedByFacet.has(entry.facetId)) {
      unscopedByFacet.set(entry.facetId, entry.version ?? 0);
    }
  }

  const nonEmptyRunIds = [...runIds];

  const [unscopedSummaries, scopedSummaries, assignments] = await Promise.all([
    unscopedByFacet.size > 0
      ? queryClickhouseAst(
          summaryCountsQuery({ window, versionByFacet: unscopedByFacet }),
          readOptions,
        )
      : [],
    scopedByFacet.size > 0 && scopedRuleIds.size > 0
      ? queryClickhouseAst(
          summaryCountsQuery({
            window,
            versionByFacet: scopedByFacet,
            scope: { ruleIds: [...scopedRuleIds], runIds: [...scopedRunIds] },
          }),
          readOptions,
        )
      : [],
    nonEmptyRunIds.length > 0
      ? queryClickhouseAst(
          assignmentCountsQuery({
            window,
            facetIds: allFacetIds,
            runIds: nonEmptyRunIds,
          }),
          readOptions,
        )
      : [],
  ]);
  return input.facets.map(({ facetId, runId, ruleId, skipSummaryCounts }) => {
    let summary: (typeof unscopedSummaries)[number] | undefined;
    if (!skipSummaryCounts) {
      summary = ruleId
        ? scopedSummaries.find(
            (row) => row.facet_id === facetId && row.rule_id === ruleId,
          )
        : unscopedSummaries.find((row) => row.facet_id === facetId);
    }
    const rows = runId
      ? assignments.filter(
          (row) => row.facet_id === facetId && row.clustering_run_id === runId,
        )
      : [];
    const facetTotal = rows.find((row) => Number(row.is_facet_total) === 1);
    const assignedAny = Number(facetTotal?.count ?? 0);
    const topicRows = rows.filter((row) => Number(row.is_facet_total) === 0);
    const outliers = Number(
      topicRows.find((row) => row.topic_stable_id === "")?.count ?? 0,
    );
    return {
      facetId,
      total: Number(summary?.total ?? 0),
      usable: Number(summary?.usable ?? 0),
      awaiting: Math.max(0, Number(summary?.complete ?? 0) - assignedAny),
      assigned: Number(facetTotal?.assigned ?? 0),
      outliers,
      notApplicable: Number(summary?.not_applicable ?? 0),
      insufficientInput: Number(summary?.insufficient_input ?? 0),
      emptyInput: Number(summary?.empty_input ?? 0),
      inputTooLarge: Number(summary?.input_too_large ?? 0),
      topics: topicRows
        .filter((row) => row.topic_stable_id !== "")
        .map((row) => ({
          topicId: row.topic_stable_id,
          count: Number(row.count),
        }))
        .sort((a, b) => b.count - a.count),
    };
  });
}

type TopicFacetFlowCounts = {
  /** Traces per facet and bucket; every facet's buckets sum to the same total. */
  buckets: { facetId: string; bucket: string; count: number }[];
  /** Traces per pair of buckets of neighbouring facets. */
  pairs: {
    sourceFacetId: string;
    sourceBucket: string;
    targetFacetId: string;
    targetBucket: string;
    count: number;
  }[];
};

/**
 * Exact trace counts per bucket of each facet and per bucket pair of
 * neighbouring facets, both from one per-trace read, so they add up. The
 * traces are those with an assignment in any facet's run and window; each
 * counts once per facet, by its newest assignment there.
 */
export async function getTopicFacetFlowCounts(input: {
  projectId: string;
  /** In column order, each facet once. */
  facets: {
    facetId: string;
    runId: string;
    window: TopicTimeRange;
    /** Bucket per topic id. */
    buckets: ReadonlyMap<string, string>;
  }[];
  /** Bucket of a topic without one. */
  otherBucket: string;
  /** Bucket of the outlier topic and of a trace without a row in the facet's run. */
  unassignedBucket: string;
}): Promise<TopicFacetFlowCounts> {
  const { facets } = input;
  if (facets.length === 0) return { buckets: [], pairs: [] };

  const perTrace = getClickhouseKysely()
    .selectFrom("topic_assignments as a")
    .$call(
      withoutDedup(
        ["topic_assignments"],
        "argMax per trace and facet reads the newest assignment, so older versions change nothing",
      ),
    )
    .select((eb) =>
      array(
        ...facets.map((facet) => {
          const topics = [...facet.buckets].filter(
            ([topicId]) => topicId !== "",
          );
          // `indexOf` is 0 for a topic without a bucket and 1 for the outlier topic,
          // which is also what a trace without a row in the facet reads.
          return eb.fn<string>("arrayElement", [
            typedValue<string[]>(
              [
                input.otherBucket,
                input.unassignedBucket,
                ...topics.map(([, bucket]) => bucket),
              ],
              "Array(String)",
            ),
            eb(
              eb.fn<number>("indexOf", [
                typedValue<string[]>(
                  ["", ...topics.map(([topicId]) => topicId)],
                  "Array(String)",
                ),
                argMaxIf(
                  eb.ref("a.topic_stable_id"),
                  tuple(
                    eb.ref("a.facet_version"),
                    eb.ref("a.created_at"),
                    eb.ref("a.origin"),
                  ),
                  eb("a.facet_id", "=", facet.facetId),
                ),
              ]),
              "+",
              literal(1),
            ),
          ]);
        }),
      ).as("buckets"),
    )
    .where("a.trace_id", "!=", literal(""))
    .where((eb) =>
      eb.or(
        facets.map((facet) => {
          const { from, to } = topicTimeRangeSchema.parse(facet.window);
          return eb.and([
            eb("a.facet_id", "=", facet.facetId),
            eb("a.clustering_run_id", "=", facet.runId),
            eb("a.unit_start_time", ">=", from),
            eb("a.unit_start_time", "<", to),
          ]);
        }),
      ),
    )
    .where((eb) =>
      eb.not(
        startsWith(
          eb.ref("a.environment"),
          literal(INTERNAL_EVAL_ENVIRONMENT_PREFIX),
        ),
      ),
    )
    .where(
      "a.environment",
      "not in",
      PUBLIC_INTERNAL_EVAL_ENVIRONMENTS.map((environment) =>
        literal(environment),
      ),
    )
    .groupBy("a.trace_id");

  // Pair n joins facets n and n + 1. A single facet keeps pair 1, whose target reads ''.
  const pairNumbers = facets.slice(1).map((_, index) => index + 1);
  const query = getClickhouseKysely()
    .selectFrom(perTrace.as("t"))
    .$call(
      arrayJoin(() => ({
        pair: typedValue<number[]>(
          pairNumbers.length > 0 ? pairNumbers : [1],
          "Array(UInt8)",
        ),
      })),
    )
    .select((eb) => [
      aliasRef<number>("pair").as("pair"),
      eb
        .fn<string>("arrayElement", [eb.ref("t.buckets"), aliasRef("pair")])
        .as("source"),
      eb
        .fn<string>("arrayElement", [
          eb.ref("t.buckets"),
          eb(aliasRef<number>("pair"), "+", literal(1)),
        ])
        .as("target"),
      count().as("count"),
    ])
    .groupBy([aliasRef("pair"), aliasRef("source"), aliasRef("target")]);

  const rows = await queryClickhouseAst(query, {
    ...READ_OPTIONS,
    projectId: input.projectId,
    tags: { route: "topics-facet-flows" },
  });

  const bucketCounts = new Map<string, Map<string, number>>();
  const addToBucket = (facetId: string, bucket: string, traces: number) => {
    const counts = bucketCounts.get(facetId) ?? new Map<string, number>();
    counts.set(bucket, (counts.get(bucket) ?? 0) + traces);
    bucketCounts.set(facetId, counts);
  };
  const pairs: TopicFacetFlowCounts["pairs"] = [];
  for (const row of rows) {
    const source = facets[row.pair - 1];
    const target = facets[row.pair];
    if (!source) continue;
    const traces = Number(row.count);
    addToBucket(source.facetId, row.source, traces);
    if (!target) continue;
    // The last facet starts no pair; its buckets are the targets of the pair before it.
    if (row.pair === facets.length - 1)
      addToBucket(target.facetId, row.target, traces);
    pairs.push({
      sourceFacetId: source.facetId,
      sourceBucket: row.source,
      targetFacetId: target.facetId,
      targetBucket: row.target,
      count: traces,
    });
  }
  return {
    buckets: [...bucketCounts].flatMap(([facetId, counts]) =>
      [...counts].map(([bucket, traces]) => ({
        facetId,
        bucket,
        count: traces,
      })),
    ),
    pairs,
  };
}

/**
 * Facet summaries written in `[start, end)`, by `created_at`, except those
 * written without a model call, as billing counts them. Rows
 * are not deduplicated (no `FINAL`), so a source re-summarized before a merge
 * counts once per write. `created_at` is outside the sort key, so this scans
 * the table; it runs only from the self-hosted telemetry job.
 */
export async function getTopicFacetSummaryCountsByProjectInCreationInterval({
  start,
  end,
}: {
  start: Date;
  end: Date;
}): Promise<{ projectId: string; count: number }[]> {
  const rows = await queryClickhouse<{ project_id: string; count: string }>({
    query: `
      SELECT project_id, count() AS count
      FROM topic_facet_summaries
      WHERE created_at >= {start: DateTime64(3, 'UTC')}
        AND created_at < {end: DateTime64(3, 'UTC')}
        AND processing_state NOT IN ('empty_input', 'input_too_large')
      GROUP BY project_id
    `,
    params: {
      start: convertDateToClickhouseDateTime(start),
      end: convertDateToClickhouseDateTime(end),
    },
    clickhouseConfigs: { request_timeout: 300_000 },
  });
  return rows.map((row) => ({
    projectId: row.project_id,
    count: Number(row.count),
  }));
}
