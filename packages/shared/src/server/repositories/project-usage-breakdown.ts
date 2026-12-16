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
  /** Top N observation counts by instrumentation scope name (by event start time). */
  byInstrumentationScope: ProjectUsageBreakdownItem[];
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

/** @knipignore Unit tests check the label mapping for each observation type. */
export function formatObservationTypeLabel(type: string): string {
  const normalized = type.trim();
  if (!normalized) return "Observation";
  return normalized
    .toLowerCase()
    .split(/[_\s-]+/)
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

/** @knipignore Unit tests check the zero-total and zero-count guards. */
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

  const byScopeQuery = applyBaseFilters(db.selectFrom("events_truncated"))
    .select((eb) => [eb.ref("scope_name").as("scope"), count().as("count")])
    .groupBy("scope")
    .orderBy(aliasRef("count"), "desc")
    .limit(topNamesLimit);

  return {
    byObsTypeQuery,
    byObsNameQuery,
    byEnvironmentQuery,
    byScopeQuery,
  };
}

/**
 * @knipignore Unit tests assert the compiled SQL is bounded, project-scoped, and avoids FINAL.
 */
export function compileEventsObservationBreakdownQueriesForTest(params: {
  projectId: string;
  from: Date;
  to: Date;
  topNamesLimit: number;
}) {
  const { byObsTypeQuery, byObsNameQuery, byEnvironmentQuery, byScopeQuery } =
    buildEventsObservationBreakdownQueries(params);
  return {
    byObsTypeSql: compileClickhouseQuery(byObsTypeQuery, params.projectId).sql,
    byObsNameSql: compileClickhouseQuery(byObsNameQuery, params.projectId).sql,
    byEnvironmentSql: compileClickhouseQuery(
      byEnvironmentQuery,
      params.projectId,
    ).sql,
    byScopeSql: compileClickhouseQuery(byScopeQuery, params.projectId).sql,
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

  const { byObsTypeQuery, byObsNameQuery, byEnvironmentQuery, byScopeQuery } =
    buildEventsObservationBreakdownQueries({
      from: eventsFrom,
      to: end,
      topNamesLimit,
    });

  const [ledgerBucketRows, obsTypeRows, obsNameRows, envRows, scopeRows] =
    await Promise.all([
      getBillableUnitCountsByProjectAndBucket({
        projectIds: [projectId],
        from,
        to: end,
        granularity,
      }),
      eventsWindowOpen
        ? queryClickhouseAst(byObsTypeQuery, {
            projectId,
            tags: { route: "projectUsage.breakdown.obsTypes" },
            preferredClickhouseService: "EventsReadOnly",
            clickhouseConfigs: { request_timeout: 60_000 },
          })
        : Promise.resolve([]),
      eventsWindowOpen
        ? queryClickhouseAst(byObsNameQuery, {
            projectId,
            tags: { route: "projectUsage.breakdown.obsNames" },
            preferredClickhouseService: "EventsReadOnly",
            clickhouseConfigs: { request_timeout: 60_000 },
          })
        : Promise.resolve([]),
      eventsWindowOpen
        ? queryClickhouseAst(byEnvironmentQuery, {
            projectId,
            tags: { route: "projectUsage.breakdown.environments" },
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

  const byType = [...nonObservationTypes, ...observationTypeItems]
    .sort((a, b) => b.count - a.count)
    .map((item) =>
      buildBreakdownItem({ ...item, shareDenominator: totalCount }),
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
        shareDenominator: totalCount,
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
    .map((row) => buildBreakdownItem({ ...row, shareDenominator: totalCount }));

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
    byType,
    byObservationName: {
      items: byObservationNameItems,
      limit: topNamesLimit,
    },
    byEnvironment,
    byInstrumentationScope,
    usageRecordedFrom: ledgerStart?.toISOString() ?? null,
  };
}
