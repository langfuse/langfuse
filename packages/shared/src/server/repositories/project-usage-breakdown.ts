import { env } from "../../env";
import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import { aliasRef, concat, count, literal } from "../query-ast/extensions";
import {
  type BillableEventType,
  type BillableUnitBucketGranularity,
  getBillableEventsLedgerStart,
  getBillableUnitBucketGranularity,
  getBillableUnitBucketStarts,
  getBillableUnitCountsByProjectAndBucket,
} from "./billable-events";

const DEFAULT_TOP_NAMES_LIMIT = 20;
const MAX_TOP_NAMES_LIMIT = 50;
const MAX_TYPES_LIMIT = 50;
const MAX_ENVIRONMENTS_LIMIT = 100;

/**
 * Mirrors `billable_events_observations_mv`: synthetic trace-root spans
 * emitted by dual-write or backfill are billed as traces, not observations.
 */
const SYNTHETIC_TRACE_SPAN_SOURCES = [
  "ingestion-dual-write",
  "backfill-traces",
] as const;

export interface ProjectUsageBreakdownItem {
  key: string;
  label: string;
  /** Optional secondary tag (e.g. observation type on top-names rows). */
  category?: string;
  count: number;
  /** Fraction of total project billable units in `[from, to)`, in `[0, 1]`. */
  share: number;
}

export interface ProjectUsageTimeSeriesRow {
  /** ISO-8601 UTC start of the bucket. */
  bucket: string;
  unitType: BillableEventType;
  count: number;
}

export interface ProjectUsageBreakdownResult {
  from: string;
  to: string;
  total: {
    count: number;
  };
  /**
   * Stacked time-series across all four billable unit types (traces,
   * observations, scores, facet results). The sum of `rows` equals
   * `total.count` and matches the org Usage & Billing dashboard.
   */
  timeSeries: {
    granularity: BillableUnitBucketGranularity;
    buckets: string[];
    rows: ProjectUsageTimeSeriesRow[];
  };
  /** Billable units by event / observation type. */
  byType: ProjectUsageBreakdownItem[];
  /** Top N observation names by event start time. */
  byObservationName: {
    items: ProjectUsageBreakdownItem[];
    limit: number;
  };
  /** Observation counts by environment (by event start time). */
  byEnvironment: ProjectUsageBreakdownItem[];
  /** Earliest ledger timestamp in UTC when the ledger started recording. */
  usageRecordedFrom: string | null;
}

export interface ProjectUsageBreakdownParams {
  projectId: string;
  from: Date;
  to: Date;
  topNamesLimit?: number;
  writeMode?: typeof env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
}

const BILLABLE_EVENT_TYPE_LABELS: Record<BillableEventType, string> = {
  trace: "Trace",
  observation: "Observation",
  score: "Score",
  topic_facet_summary: "Facet result",
};

export function formatObservationTypeLabel(type: string): string {
  const normalized = type.trim();
  if (!normalized) return "Observation";
  return normalized
    .toLowerCase()
    .split(/[_\s-]+/)
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

export function computeShare(countValue: number, total: number): number {
  if (total <= 0 || countValue <= 0) return 0;
  return countValue / total;
}

const buildBreakdownItem = (params: {
  key: string;
  label: string;
  category?: string;
  count: number;
  shareDenominator: number;
}): ProjectUsageBreakdownItem => ({
  key: params.key,
  label: params.label,
  ...(params.category ? { category: params.category } : {}),
  count: params.count,
  share: computeShare(params.count, params.shareDenominator),
});

/**
 * Builds the ClickHouse query ASTs for observation sub-type, top-N observation
 * name, and environment drill-downs on `events_truncated` (routed to
 * `events_core` by `queryClickhouseAst`, never `FINAL`).
 *
 * Exported for unit-level SQL compilation tests.
 */
function buildEventsObservationBreakdownQueries(params: {
  from: Date;
  to: Date;
  topNamesLimit: number;
}) {
  const { from, to, topNamesLimit } = params;
  const db = getClickhouseKysely();

  const applyBaseFilters = <
    T extends ReturnType<typeof db.selectFrom<"events_truncated">>,
  >(
    q: T,
  ) =>
    q
      .where("start_time", ">=", from)
      .where("start_time", "<", to)
      .where("is_deleted", "=", literal(0))
      .where((eb) =>
        eb.not(
          eb.and([
            eb("span_id", "=", concat(literal("t-"), eb.ref("trace_id"))),
            eb(
              "source",
              "in",
              SYNTHETIC_TRACE_SPAN_SOURCES.map((s) => literal(s)),
            ),
          ]),
        ),
      );

  const byObsTypeQuery = applyBaseFilters(db.selectFrom("events_truncated"))
    .select((eb) => [eb.ref("type").as("type"), count().as("count")])
    .groupBy("type")
    .orderBy(aliasRef("count"), "desc")
    .limit(MAX_TYPES_LIMIT);

  const byObsNameQuery = applyBaseFilters(db.selectFrom("events_truncated"))
    .select((eb) => [
      eb.ref("name").as("name"),
      eb.ref("type").as("type"),
      count().as("count"),
    ])
    .groupBy(["name", "type"])
    .orderBy(aliasRef("count"), "desc")
    .limit(topNamesLimit);

  const byEnvironmentQuery = applyBaseFilters(db.selectFrom("events_truncated"))
    .select((eb) => [
      eb.ref("environment").as("environment"),
      count().as("count"),
    ])
    .groupBy("environment")
    .orderBy(aliasRef("count"), "desc")
    .limit(MAX_ENVIRONMENTS_LIMIT);

  return { byObsTypeQuery, byObsNameQuery, byEnvironmentQuery };
}

/**
 * Compiles the events-table observation queries for testing without executing.
 */
export function compileEventsObservationBreakdownQueriesForTest(params: {
  projectId: string;
  from: Date;
  to: Date;
  topNamesLimit: number;
}) {
  const { byObsTypeQuery, byObsNameQuery, byEnvironmentQuery } =
    buildEventsObservationBreakdownQueries(params);
  return {
    byObsTypeSql: compileClickhouseQuery(byObsTypeQuery, params.projectId).sql,
    byObsNameSql: compileClickhouseQuery(byObsNameQuery, params.projectId).sql,
    byEnvironmentSql: compileClickhouseQuery(
      byEnvironmentQuery,
      params.projectId,
    ).sql,
  };
}

/**
 * Returns a project's billable-unit breakdown over `[from, to)` for v4 write
 * modes (`dual` / `events_only`):
 * - Stacked time-series across all 4 billable unit types from `billable_events`
 *   (matching the org Usage & Billing dashboard and billing metering).
 * - Observation sub-types, top N observation names, and environments from
 *   `events_core` by event `start_time`.
 */
export async function getProjectUsageBreakdown(
  params: ProjectUsageBreakdownParams,
): Promise<ProjectUsageBreakdownResult> {
  const {
    projectId,
    from,
    to: requestedTo,
    writeMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
  } = params;

  if (writeMode === "legacy") {
    throw new Error(
      "Project usage breakdown requires v4 write mode (LANGFUSE_MIGRATION_V4_WRITE_MODE=dual or events_only)",
    );
  }

  const topNamesLimit = Math.min(
    MAX_TOP_NAMES_LIMIT,
    Math.max(1, Math.floor(params.topNamesLimit ?? DEFAULT_TOP_NAMES_LIMIT)),
  );

  const end = new Date(Math.min(requestedTo.getTime(), Date.now()));
  if (end.getTime() <= from.getTime()) {
    const granularity = getBillableUnitBucketGranularity(from, requestedTo);
    const ledgerStart = await getBillableEventsLedgerStart();
    return {
      from: from.toISOString(),
      to: requestedTo.toISOString(),
      total: { count: 0 },
      timeSeries: { granularity, buckets: [], rows: [] },
      byType: [],
      byObservationName: { items: [], limit: topNamesLimit },
      byEnvironment: [],
      usageRecordedFrom: ledgerStart?.toISOString() ?? null,
    };
  }

  const granularity = getBillableUnitBucketGranularity(from, end);
  const buckets = getBillableUnitBucketStarts(from, end, granularity).map((b) =>
    b.toISOString(),
  );

  const { byObsTypeQuery, byObsNameQuery, byEnvironmentQuery } =
    buildEventsObservationBreakdownQueries({ from, to: end, topNamesLimit });

  const [ledgerBucketRows, obsTypeRows, obsNameRows, envRows, ledgerStart] =
    await Promise.all([
      getBillableUnitCountsByProjectAndBucket({
        projectIds: [projectId],
        from,
        to: end,
        granularity,
      }),
      queryClickhouseAst(byObsTypeQuery, {
        projectId,
        tags: { route: "projectUsage.breakdown.obsTypes" },
        preferredClickhouseService: "EventsReadOnly",
        clickhouseConfigs: { request_timeout: 60_000 },
      }),
      queryClickhouseAst(byObsNameQuery, {
        projectId,
        tags: { route: "projectUsage.breakdown.obsNames" },
        preferredClickhouseService: "EventsReadOnly",
        clickhouseConfigs: { request_timeout: 60_000 },
      }),
      queryClickhouseAst(byEnvironmentQuery, {
        projectId,
        tags: { route: "projectUsage.breakdown.environments" },
        preferredClickhouseService: "EventsReadOnly",
        clickhouseConfigs: { request_timeout: 60_000 },
      }),
      getBillableEventsLedgerStart(),
    ]);

  const timeSeriesRows: ProjectUsageTimeSeriesRow[] = [];
  const ledgerTotalsByType = new Map<BillableEventType, number>();
  let totalCount = 0;

  for (const row of ledgerBucketRows) {
    const c = Number(row.count);
    if (c <= 0) continue;
    totalCount += c;
    ledgerTotalsByType.set(
      row.eventType,
      (ledgerTotalsByType.get(row.eventType) ?? 0) + c,
    );
    timeSeriesRows.push({
      bucket: row.bucket.toISOString(),
      unitType: row.eventType,
      count: c,
    });
  }

  const nonObservationTypes: Array<{
    key: string;
    label: string;
    category: string;
    count: number;
  }> = [];
  for (const eventType of ["trace", "score", "topic_facet_summary"] as const) {
    const countValue = ledgerTotalsByType.get(eventType) ?? 0;
    if (countValue > 0) {
      nonObservationTypes.push({
        key: eventType,
        label: BILLABLE_EVENT_TYPE_LABELS[eventType],
        category: eventType,
        count: countValue,
      });
    }
  }

  const parsedObsTypes = obsTypeRows
    .map((row) => ({
      key: `observation:${row.type || "UNKNOWN"}`,
      label: formatObservationTypeLabel(row.type),
      category: "observation",
      count: Number(row.count),
    }))
    .filter((row) => row.count > 0);

  const ledgerObservationCount = ledgerTotalsByType.get("observation") ?? 0;
  const observationTypeItems = [...parsedObsTypes];
  if (observationTypeItems.length === 0 && ledgerObservationCount > 0) {
    observationTypeItems.push({
      key: "observation",
      label: BILLABLE_EVENT_TYPE_LABELS.observation,
      category: "observation",
      count: ledgerObservationCount,
    });
  }

  // Each drill-down divides by the total of its own source so shares stay within
  // 0-100% even when events-table history is not in the ledger (v4 backfills).
  const typeItems = [...nonObservationTypes, ...observationTypeItems].sort(
    (a, b) => b.count - a.count,
  );
  const typeItemsTotal = typeItems.reduce((sum, item) => sum + item.count, 0);
  const byType = typeItems.map((item) =>
    buildBreakdownItem({ ...item, shareDenominator: typeItemsTotal }),
  );

  const eventObservationTotal = obsTypeRows.reduce(
    (sum, row) => sum + Number(row.count),
    0,
  );

  const byObservationNameItems = obsNameRows
    .map((row) => {
      const countValue = Number(row.count);
      const obsType = row.type || "UNKNOWN";
      return buildBreakdownItem({
        key: `${obsType}:${row.name}`,
        label: row.name.trim() ? row.name : "(unnamed)",
        category: obsType,
        count: countValue,
        shareDenominator: eventObservationTotal,
      });
    })
    .filter((item) => item.count > 0);

  const byEnvironment = envRows
    .map((row) => ({
      key: row.environment,
      label: row.environment.trim() ? row.environment : "(unset)",
      count: Number(row.count),
    }))
    .filter((row) => row.count > 0)
    .map((row) =>
      buildBreakdownItem({ ...row, shareDenominator: eventObservationTotal }),
    );

  return {
    from: from.toISOString(),
    to: end.toISOString(),
    total: { count: totalCount },
    timeSeries: {
      granularity,
      buckets,
      rows: timeSeriesRows,
    },
    byType,
    byObservationName: {
      items: byObservationNameItems,
      limit: topNamesLimit,
    },
    byEnvironment,
    usageRecordedFrom: ledgerStart?.toISOString() ?? null,
  };
}
