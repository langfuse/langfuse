import type { Expression } from "kysely";
import { env } from "../../env";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  aliasRef,
  byteLength,
  concat,
  literal,
  toStringValue,
  uniqExact,
} from "../query-ast/extensions";
import {
  type BillableEventType,
  type BillableUnitBucketGranularity,
  getBillableEventsLedgerStart,
  getBillableUnitBucketGranularity,
  getBillableUnitBucketStarts,
  getBillableUnitCountsByProjectAndBucket,
} from "./billable-events";

const TOP_N_LIMIT = 20;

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
  /** Top 20 observation names by event start time. */
  byObservationName: ProjectUsageBreakdownItem[];
  /** Top 20 observation counts by instrumentation scope name (by event start time). */
  byInstrumentationScope: ProjectUsageBreakdownItem[];
  /** Earliest ledger timestamp in UTC when the ledger started recording. */
  usageRecordedFrom: string | null;
}

export interface ProjectUsageBreakdownParams {
  projectId: string;
  from: Date;
  to: Date;
  writeMode?: typeof env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
}

function computeShare(countValue: number, total: number): number {
  if (total <= 0 || countValue <= 0) return 0;
  return countValue / total;
}

function buildBreakdownItem(params: {
  key: string;
  label: string;
  category?: string;
  count: number;
  shareDenominator: number;
}): ProjectUsageBreakdownItem {
  return {
    key: params.key,
    label: params.label,
    ...(params.category !== undefined ? { category: params.category } : {}),
    count: params.count,
    share: computeShare(params.count, params.shareDenominator),
  };
}

/**
 * Counts distinct observations. A span id is only unique within its trace, so
 * the key is the same length-prefixed `(trace_id, span_id)` string the billing
 * ledger uses for observation `event_id`s.
 */
const countDistinctObservations = (
  traceId: Expression<string>,
  spanId: Expression<string>,
) =>
  uniqExact(
    concat(
      toStringValue(byteLength(traceId)),
      literal(":"),
      traceId,
      literal(":"),
      spanId,
    ),
  );

/**
 * Builds the ClickHouse query ASTs for top-20 observation name and
 * instrumentation scope drill-downs on `events_truncated` (routed to
 * `events_core` by `queryClickhouseAst`, never `FINAL`).
 */
function buildEventsObservationBreakdownQueries(params: {
  from: Date;
  to: Date;
}) {
  const { from, to } = params;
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
      // Mirrors the `billable_events_observations_mv` predicate: synthetic
      // trace-root spans from dual-write or backfill are billed as traces.
      .where((eb) =>
        eb.not(
          eb.and([
            eb("span_id", "=", concat(literal("t-"), eb.ref("trace_id"))),
            eb.or([
              eb("source", "like", "%-dual-write%"),
              eb("source", "like", "%-backfill"),
            ]),
          ]),
        ),
      );

  const byObsNameQuery = applyBaseFilters(db.selectFrom("events_truncated"))
    .select((eb) => [
      eb.ref("name").as("name"),
      eb.ref("type").as("type"),
      countDistinctObservations(eb.ref("trace_id"), eb.ref("span_id")).as(
        "count",
      ),
    ])
    .groupBy(["name", "type"])
    .orderBy(aliasRef("count"), "desc")
    .limit(TOP_N_LIMIT);

  const byScopeQuery = applyBaseFilters(db.selectFrom("events_truncated"))
    .select((eb) => [
      eb.ref("scope_name").as("scope"),
      countDistinctObservations(eb.ref("trace_id"), eb.ref("span_id")).as(
        "count",
      ),
    ])
    .groupBy("scope")
    .orderBy(aliasRef("count"), "desc")
    .limit(TOP_N_LIMIT);

  return {
    byObsNameQuery,
    byScopeQuery,
  };
}

/**
 * Returns a project's billable-unit breakdown over `[from, to)` for v4 write
 * modes (`dual` / `events_only`):
 * - Stacked time-series across all 4 billable unit types from `billable_events`
 *   (matching the org Usage & Billing dashboard and billing metering).
 * - Top 20 observation names and instrumentation scopes from `events_core` by
 *   event `start_time`.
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

  const end = new Date(Math.min(requestedTo.getTime(), Date.now()));
  if (end.getTime() <= from.getTime()) {
    const granularity = getBillableUnitBucketGranularity(from, requestedTo);
    const ledgerStart = await getBillableEventsLedgerStart();
    return {
      from: from.toISOString(),
      to: requestedTo.toISOString(),
      total: { count: 0 },
      timeSeries: { granularity, buckets: [], rows: [] },
      byObservationName: [],
      byInstrumentationScope: [],
      usageRecordedFrom: ledgerStart?.toISOString() ?? null,
    };
  }

  const granularity = getBillableUnitBucketGranularity(from, end);
  const buckets = getBillableUnitBucketStarts(from, end, granularity).map((b) =>
    b.toISOString(),
  );

  // Events before the ledger's first row have no billable counterpart, so the
  // drill-downs start where the ledger starts and every share divides by the
  // same ledger total.
  const ledgerStart = await getBillableEventsLedgerStart();
  const eventsFrom =
    ledgerStart && ledgerStart.getTime() > from.getTime() ? ledgerStart : from;
  const eventsWindowOpen = ledgerStart !== null && eventsFrom < end;

  const { byObsNameQuery, byScopeQuery } =
    buildEventsObservationBreakdownQueries({
      from: eventsFrom,
      to: end,
    });

  const [ledgerBucketRows, obsNameRows, scopeRows] = await Promise.all([
    getBillableUnitCountsByProjectAndBucket({
      projectIds: [projectId],
      from,
      to: end,
      granularity,
    }),
    eventsWindowOpen
      ? queryClickhouseAst(byObsNameQuery, {
          projectId,
          tags: { route: "projectUsage.breakdown.obsNames" },
          preferredClickhouseService: "EventsReadOnly",
          clickhouseConfigs: { request_timeout: 60_000 },
        })
      : Promise.resolve([]),
    eventsWindowOpen
      ? queryClickhouseAst(byScopeQuery, {
          projectId,
          tags: { route: "projectUsage.breakdown.scopes" },
          preferredClickhouseService: "EventsReadOnly",
          clickhouseConfigs: { request_timeout: 60_000 },
        })
      : Promise.resolve([]),
  ]);

  const timeSeriesRows: ProjectUsageTimeSeriesRow[] = [];
  let totalCount = 0;

  for (const row of ledgerBucketRows) {
    const c = Number(row.count);
    if (c <= 0) continue;
    totalCount += c;
    timeSeriesRows.push({
      bucket: row.bucket.toISOString(),
      unitType: row.eventType,
      count: c,
    });
  }

  const byObservationName = obsNameRows
    .map((row) => {
      const countValue = Number(row.count);
      const obsType = row.type || "UNKNOWN";
      return buildBreakdownItem({
        key: `${obsType}:${row.name}`,
        label: row.name.trim() ? row.name : "(unnamed)",
        category: obsType,
        count: countValue,
        shareDenominator: totalCount,
      });
    })
    .filter((item) => item.count > 0);

  const byInstrumentationScope = scopeRows
    .map((row) => ({
      key: row.scope,
      label: row.scope.trim() ? row.scope : "(unset)",
      count: Number(row.count),
    }))
    .filter((row) => row.count > 0)
    .map((row) => buildBreakdownItem({ ...row, shareDenominator: totalCount }));

  return {
    from: from.toISOString(),
    to: end.toISOString(),
    total: { count: totalCount },
    timeSeries: {
      granularity,
      buckets,
      rows: timeSeriesRows,
    },
    byObservationName,
    byInstrumentationScope,
    usageRecordedFrom: ledgerStart?.toISOString() ?? null,
  };
}
