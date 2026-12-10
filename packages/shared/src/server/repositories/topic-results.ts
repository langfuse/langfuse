import {
  TOPIC_SUMMARY_STATES,
  type TopicSummaryState,
  type TopicTimeRange,
} from "../../topics";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import {
  INTERNAL_EVAL_ENVIRONMENT_PREFIX,
  PUBLIC_INTERNAL_EVAL_ENVIRONMENTS,
} from "../llm/isInternalEvalEnvironment";
import {
  latestSummaryFilterSql,
  summarySourceKeySql,
  timeRangeParams,
  unitTimeFilterSql,
} from "../topics/clickhouse";
import { getPublishedTopicRunIds } from "../topics/postgres";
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
  `${expression} ${match.operator} ${params.add("DateTime64(3)", convertDateToClickhouseDateTime(match.value))}`;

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
      processing_state, summary, trace_name, environment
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
      processing_state, summary, trace_name, environment,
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
      `(unit_start_time, trace_id, facet_id${perRun && cursor.runId !== undefined ? ", clustering_run_id" : ""}) ${descending ? "<" : ">"} (${params.add("DateTime64(3)", convertDateToClickhouseDateTime(cursor.timestamp))}, ${params.add("String", cursor.traceId)}, ${params.add("String", cursor.facetId)}${perRun && cursor.runId !== undefined ? `, ${params.add("String", cursor.runId)}` : ""})`,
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
      "Array(DateTime64(3))",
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
  const baseParams = {
    projectId: input.projectId,
    internalEnvironmentPrefix: INTERNAL_EVAL_ENVIRONMENT_PREFIX,
    publicInternalEnvironments: [...PUBLIC_INTERNAL_EVAL_ENVIRONMENTS],
    ...timeRangeParams(input.window),
  };
  const scope = (
    levelSql: string,
    facetParam: string,
  ) => `project_id = {projectId:String} AND ${unitTimeFilterSql}
    AND ${levelSql} AND facet_id IN {${facetParam}:Array(String)}
    AND NOT startsWith(environment, {internalEnvironmentPrefix:String})
    AND environment NOT IN {publicInternalEnvironments:Array(String)}`;
  const tags = { route: "topics-counts", projectId: input.projectId };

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

  type SummaryCountRow = {
    facet_id: string;
    rule_id?: string;
    total: string;
    complete: string;
    usable: string;
    not_applicable: string;
    insufficient_input: string;
    empty_input: string;
    input_too_large: string;
  };

  const unscopedFacetIds = [...unscopedByFacet.keys()];
  const scopedFacetIds = [...scopedByFacet.keys()];
  const nonEmptyRunIds = [...runIds];

  const [unscopedSummaries, scopedSummaries, assignments] = await Promise.all([
    unscopedFacetIds.length > 0
      ? queryClickhouse<SummaryCountRow>({
          ...READ_OPTIONS,
          query: `SELECT facet_id, uniqCombined(unit_hash) AS total,
              uniqCombinedIf(unit_hash, processing_state = 'complete') AS complete,
              uniqCombinedIf(unit_hash, processing_state = 'complete'
                AND facet_version = {versions:Array(UInt32)}[indexOf({facetIds:Array(String)}, facet_id)]) AS usable,
              uniqCombinedIf(unit_hash, processing_state = 'not_applicable') AS not_applicable,
              uniqCombinedIf(unit_hash, processing_state = 'insufficient_input') AS insufficient_input,
              uniqCombinedIf(unit_hash, processing_state = 'empty_input') AS empty_input,
              uniqCombinedIf(unit_hash, processing_state = 'input_too_large') AS input_too_large
            FROM topic_facet_summaries WHERE ${scope("unit_type = 'trace'", "facetIds")}
            GROUP BY facet_id`,
          params: {
            ...baseParams,
            facetIds: unscopedFacetIds,
            versions: unscopedFacetIds.map(
              (id) => unscopedByFacet.get(id) ?? 0,
            ),
          },
          tags,
        })
      : Promise.resolve<SummaryCountRow[]>([]),
    scopedFacetIds.length > 0 && scopedRuleIds.size > 0
      ? queryClickhouse<SummaryCountRow>({
          ...READ_OPTIONS,
          // Fit samples and snapshot re-summaries can lack the rule in `rule_ids`; assigned to its run, they count as `assignedAny` does.
          query: `SELECT facet_id, rule_id, uniqCombined(unit_hash) AS total,
              uniqCombinedIf(unit_hash, processing_state = 'complete') AS complete,
              uniqCombinedIf(unit_hash, processing_state = 'complete'
                AND facet_version = {versions:Array(UInt32)}[indexOf({facetIds:Array(String)}, facet_id)]) AS usable,
              uniqCombinedIf(unit_hash, processing_state = 'not_applicable') AS not_applicable,
              uniqCombinedIf(unit_hash, processing_state = 'insufficient_input') AS insufficient_input,
              uniqCombinedIf(unit_hash, processing_state = 'empty_input') AS empty_input,
              uniqCombinedIf(unit_hash, processing_state = 'input_too_large') AS input_too_large
            FROM topic_facet_summaries
            ARRAY JOIN {scopedRuleIds:Array(String)} AS rule_id
            WHERE ${scope("unit_type = 'trace'", "facetIds")}
              AND (has(rule_ids, rule_id) OR (facet_id, unit_hash, rule_id) IN (
                SELECT facet_id, unit_hash, rule_id FROM topic_assignments
                WHERE ${scope("trace_id != ''", "facetIds")}
                  AND clustering_run_id IN {scopedRunIds:Array(String)}))
            GROUP BY facet_id, rule_id`,
          params: {
            ...baseParams,
            facetIds: scopedFacetIds,
            versions: scopedFacetIds.map((id) => scopedByFacet.get(id) ?? 0),
            scopedRuleIds: [...scopedRuleIds],
            scopedRunIds: [...scopedRunIds],
          },
          tags,
        })
      : Promise.resolve<SummaryCountRow[]>([]),
    nonEmptyRunIds.length > 0
      ? queryClickhouse<{
          facet_id: string;
          clustering_run_id: string;
          topic_stable_id: string;
          is_facet_total: number;
          count: string;
          assigned: string;
        }>({
          ...READ_OPTIONS,
          query: `SELECT facet_id, clustering_run_id, topic_stable_id,
              grouping(topic_stable_id) AS is_facet_total,
              uniqCombined(unit_hash) AS count,
              uniqCombinedIf(unit_hash, topic_stable_id != '') AS assigned
            FROM topic_assignments
            WHERE ${scope("trace_id != ''", "facetIds")} AND clustering_run_id != ''
              AND clustering_run_id IN {runIds:Array(String)}
            GROUP BY GROUPING SETS ((facet_id, clustering_run_id, topic_stable_id), (facet_id, clustering_run_id))`,
          params: {
            ...baseParams,
            facetIds: allFacetIds,
            runIds: nonEmptyRunIds,
          },
          tags,
        })
      : Promise.resolve([]),
  ]);
  return input.facets.map(({ facetId, runId, ruleId, skipSummaryCounts }) => {
    let summary: SummaryCountRow | undefined;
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

/**
 * Processing states written without a model call (excluded from LBU billing).
 * Must stay in sync with `billable_events_topic_facet_summaries_mv`.
 */
const NON_BILLABLE_TOPIC_SUMMARY_STATES = [
  "empty_input",
  "input_too_large",
] as const;

export type TopicFacetSummaryHourlyUsageRow = {
  projectId: string;
  hour: string;
  facetId: string;
  facetVersion: number;
  unitType: string;
  triggerType: string;
  processingState: string;
  summaryModel: string | null;
  embeddingModel: string | null;
  summaryCount: number;
  billableSummaryCount: number;
  uniqueTraceCount: number;
  uniqueSessionCount: number;
  transcriptBytesSum: number;
  inputTokensSum: number;
  outputTokensSum: number;
  inputCostSum: number;
  outputCostSum: number;
  totalCostSum: number;
};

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
      WHERE created_at >= {start: DateTime64(3)}
        AND created_at < {end: DateTime64(3)}
        AND toString(processing_state) NOT IN {nonBillableStates: Array(String)}
      GROUP BY project_id
    `,
    params: {
      start: convertDateToClickhouseDateTime(start),
      end: convertDateToClickhouseDateTime(end),
      nonBillableStates: [...NON_BILLABLE_TOPIC_SUMMARY_STATES],
    },
    clickhouseConfigs: { request_timeout: 300_000 },
  });
  return rows.map((row) => ({
    projectId: row.project_id,
    count: Number(row.count),
  }));
}

/**
 * Hourly facet summary volume, token, and cost aggregates written in
 * `[start, end)` by `created_at` across all projects, for the closed-day core
 * data S3 export.
 *
 * `billableSummaryCount` mirrors `billable_events_topic_facet_summaries_mv`
 * (excluding states written without a model call). Model names are allowlisted
 * before `GROUP BY` so distinct custom models in the same bucket collapse into
 * one sentinel group instead of producing duplicate keys. `created_at` is
 * outside the sort key, so `PREWHERE` filters on it first to skip wide columns
 * on non-matching granules.
 */
export async function getTopicFacetSummariesHourlyInCreationInterval({
  start,
  end,
  supportedModels,
  invalidModelSentinel,
}: {
  start: Date;
  end: Date;
  supportedModels: string[];
  invalidModelSentinel: string;
}): Promise<TopicFacetSummaryHourlyUsageRow[]> {
  type RawRow = {
    projectId: string;
    hour: string;
    facetId: string;
    facetVersion: string | number;
    unitType: string;
    triggerType: string;
    processingState: string;
    summaryModel: string;
    embeddingModel: string;
    summaryCount: string | number;
    billableSummaryCount: string | number;
    uniqueTraceCount: string | number;
    uniqueSessionCount: string | number;
    transcriptBytesSum: string | number;
    inputTokensSum: string | number;
    outputTokensSum: string | number;
    inputCostSum: string | number;
    outputCostSum: string | number;
    totalCostSum: string | number;
  };

  const rows = await queryClickhouse<RawRow>({
    query: `
      SELECT
        project_id AS projectId,
        formatDateTime(toStartOfHour(created_at), '%Y-%m-%dT%H:00:00.000Z', 'UTC') AS hour,
        facet_id AS facetId,
        facet_version AS facetVersion,
        toString(unit_type) AS unitType,
        toString(trigger_type) AS triggerType,
        toString(processing_state) AS processingState,
        multiIf(
          empty(summary_model), '',
          has({supportedModels: Array(String)}, toString(summary_model)), toString(summary_model),
          {invalidModelSentinel: String}
        ) AS summaryModel,
        multiIf(
          empty(embedding_model), '',
          has({supportedModels: Array(String)}, toString(embedding_model)), toString(embedding_model),
          {invalidModelSentinel: String}
        ) AS embeddingModel,
        count() AS summaryCount,
        countIf(toString(processing_state) NOT IN {nonBillableStates: Array(String)}) AS billableSummaryCount,
        uniqCombinedIf(trace_id, trace_id != '') AS uniqueTraceCount,
        uniqCombinedIf(session_id, session_id != '') AS uniqueSessionCount,
        sum(toUInt64(transcript_bytes)) AS transcriptBytesSum,
        sum(arraySum(mapValues(mapFilter((k, _v) -> positionCaseInsensitive(k, 'input') > 0, usage_details)))) AS inputTokensSum,
        sum(arraySum(mapValues(mapFilter((k, _v) -> positionCaseInsensitive(k, 'output') > 0, usage_details)))) AS outputTokensSum,
        toFloat64(sum(calculated_input_cost)) AS inputCostSum,
        toFloat64(sum(calculated_output_cost)) AS outputCostSum,
        toFloat64(sum(calculated_total_cost)) AS totalCostSum
      FROM topic_facet_summaries
      PREWHERE created_at >= {start: DateTime64(3, 'UTC')}
        AND created_at < {end: DateTime64(3, 'UTC')}
      GROUP BY
        projectId,
        hour,
        facetId,
        facetVersion,
        unitType,
        triggerType,
        processingState,
        summaryModel,
        embeddingModel
      ORDER BY
        projectId,
        hour,
        facetId,
        facetVersion,
        unitType,
        triggerType,
        processingState,
        summaryModel,
        embeddingModel
    `,
    params: {
      start: convertDateToClickhouseDateTime(start),
      end: convertDateToClickhouseDateTime(end),
      supportedModels,
      invalidModelSentinel,
      nonBillableStates: [...NON_BILLABLE_TOPIC_SUMMARY_STATES],
    },
    preferredClickhouseService: "ReadOnly",
    clickhouseSettings: { max_threads: 2 },
    clickhouseConfigs: { request_timeout: 300_000 },
    tags: { surface: "worker", route: "core-data-topics-usage-export" },
  });

  return rows.map((row) => ({
    projectId: row.projectId,
    hour: row.hour,
    facetId: row.facetId,
    facetVersion: Number(row.facetVersion),
    unitType: row.unitType,
    triggerType: row.triggerType,
    processingState: row.processingState,
    summaryModel: row.summaryModel === "" ? null : row.summaryModel,
    embeddingModel: row.embeddingModel === "" ? null : row.embeddingModel,
    summaryCount: Number(row.summaryCount),
    billableSummaryCount: Number(row.billableSummaryCount),
    uniqueTraceCount: Number(row.uniqueTraceCount),
    uniqueSessionCount: Number(row.uniqueSessionCount),
    transcriptBytesSum: Number(row.transcriptBytesSum),
    inputTokensSum: Number(row.inputTokensSum),
    outputTokensSum: Number(row.outputTokensSum),
    inputCostSum: Number(row.inputCostSum),
    outputCostSum: Number(row.outputCostSum),
    totalCostSum: Number(row.totalCostSum),
  }));
}
