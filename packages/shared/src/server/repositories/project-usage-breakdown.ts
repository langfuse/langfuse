import {
  CORRECTION_SCORES_BILLABLE_FROM,
  LISTABLE_SCORE_TYPES,
} from "../../domain/scores";
import { env } from "../../env";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  aliasRef,
  concat,
  count,
  countIf,
  endsWith,
  literal,
  position,
  toDate,
  toMonday,
  toStartOfHour,
  toStartOfMonth,
  tuple,
  uniqCombinedIf,
  withoutDedup,
} from "../query-ast/extensions";
import { DATETIME_MAX_SECONDS } from "../query-ast/schema";
import {
  type BillableEventType,
  type BillableUnitBucketGranularity,
  getBillableEventsLedgerStart,
  getBillableUnitBucketGranularity,
  getBillableUnitBucketStarts,
  getBillableUnitCountsByProjectAndBucket,
} from "./billable-events";

const LEGACY_USAGE_DEDUP_REASON =
  "project usage breakdown counts ingested rows without collapsing ReplacingMergeTree versions";

const DEFAULT_TOP_NAMES_LIMIT = 20;
const MAX_TOP_NAMES_LIMIT = 50;
const MAX_ENVIRONMENTS_LIMIT = 100;
const MAX_TYPES_LIMIT = 50;

export type ProjectUsageBreakdownItem = {
  key: string;
  label: string;
  category?: string;
  currentCount: number;
  previousCount: number;
  share: number;
  delta: number;
  trendPercent: number | null;
};

export type ProjectUsageTimeSeriesRow = {
  bucket: string;
  unitType: BillableEventType;
  count: number;
};

export type ProjectUsageBreakdownResult = {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  total: {
    currentCount: number;
    previousCount: number;
    delta: number;
    trendPercent: number | null;
  };
  timeSeries: {
    granularity: BillableUnitBucketGranularity;
    buckets: string[];
    rows: ProjectUsageTimeSeriesRow[];
  };
  byType: ProjectUsageBreakdownItem[];
  byObservationName: {
    items: ProjectUsageBreakdownItem[];
    totalObservations: number;
    limit: number;
  };
  byEnvironment: ProjectUsageBreakdownItem[];
  usageRecordedFrom: string | null;
  source: "ledger" | "legacy";
};

export type ProjectUsageBreakdownParams = {
  projectId: string;
  from: Date;
  to: Date;
  topNamesLimit?: number;
  writeMode?: typeof env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
};

const BILLABLE_EVENT_TYPE_LABELS: Record<BillableEventType, string> = {
  trace: "Trace",
  observation: "Observation",
  score: "Score",
  topic_facet_summary: "Facet result",
};

/**
 * Formats an observation type enum (e.g. `GENERATION`, `SPAN`) into a
 * sentence-case label (`Generation`, `Span`).
 */
export function formatObservationTypeLabel(rawType: string): string {
  const trimmed = rawType.trim();
  if (!trimmed) return "Unknown";
  return trimmed
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^[a-z]/, (char) => char.toUpperCase());
}

/**
 * Percent change vs previous period. Returns `null` when `previous === 0` so
 * callers can distinguish "New" (`current > 0`) from flat zero (`current === 0`).
 */
export function computeTrendPercent(
  current: number,
  previous: number,
): number | null {
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

export function computeShare(count: number, total: number): number {
  if (total <= 0 || count <= 0) return 0;
  return count / total;
}

function buildBreakdownItem(params: {
  key: string;
  label: string;
  category?: string;
  currentCount: number;
  previousCount: number;
  shareDenominator: number;
}): ProjectUsageBreakdownItem {
  const {
    key,
    label,
    category,
    currentCount,
    previousCount,
    shareDenominator,
  } = params;
  return {
    key,
    label,
    ...(category !== undefined ? { category } : {}),
    currentCount,
    previousCount,
    share: computeShare(currentCount, shareDenominator),
    delta: currentCount - previousCount,
    trendPercent: computeTrendPercent(currentCount, previousCount),
  };
}

/**
 * Clamps a JS Date to whole seconds in `[0, DATETIME_MAX_SECONDS]` for
 * `billable_events.ingested_at` (`DateTime('UTC')`).
 */
function ceilToDateTimeSecond(date: Date): Date {
  const seconds = Math.min(
    DATETIME_MAX_SECONDS,
    Math.max(0, Math.ceil(date.getTime() / 1000)),
  );
  return new Date(seconds * 1000);
}

/**
 * Builds the `events_truncated` (`events_core`) queries for observation
 * sub-types and top N observation names in `[prevFrom, to)`. Uses the primary
 * key prefix `(project_id, toStartOfMinute(start_time))` without `FINAL` and
 * excludes synthetic dual-write/backfill trace spans to match
 * `billable_events_observations_mv`.
 */
export function buildEventsObservationBreakdownQueries(params: {
  prevFrom: Date;
  from: Date;
  to: Date;
  topNamesLimit: number;
}) {
  const { prevFrom, from, to, topNamesLimit } = params;
  const db = getClickhouseKysely();

  const baseEventsQuery = () =>
    db
      .selectFrom("events_truncated")
      .where("start_time", ">=", prevFrom)
      .where("start_time", "<", to)
      .where("is_deleted", "=", literal(0))
      .where((eb) =>
        eb.not(
          eb.and([
            eb("span_id", "=", concat(literal("t-"), eb.ref("trace_id"))),
            eb.or([
              eb(
                position(eb.ref("source"), literal("-dual-write")),
                ">",
                literal(0),
              ),
              endsWith(eb.ref("source"), literal("-backfill")),
            ]),
          ]),
        ),
      );

  const byObservationType = baseEventsQuery()
    .select((eb) => [
      eb.ref("type").as("type"),
      countIf(eb("start_time", ">=", from)).as("current_count"),
      countIf(eb("start_time", "<", from)).as("previous_count"),
    ])
    .groupBy("type")
    .orderBy(aliasRef("current_count"), "desc")
    .orderBy(aliasRef("previous_count"), "desc")
    .limit(MAX_TYPES_LIMIT);

  const byObservationName = baseEventsQuery()
    .select((eb) => [
      eb.ref("name").as("name"),
      eb.ref("type").as("type"),
      countIf(eb("start_time", ">=", from)).as("current_count"),
      countIf(eb("start_time", "<", from)).as("previous_count"),
    ])
    .groupBy(["name", "type"])
    .having(aliasRef("current_count"), ">", literal(0))
    .orderBy(aliasRef("current_count"), "desc")
    .orderBy(aliasRef("previous_count"), "desc")
    .limit(topNamesLimit);

  return { byObservationType, byObservationName };
}

/**
 * Builds the `billable_events` ledger queries for event types and environments
 * across `[prevFrom, to)` in a single scan per dimension using the primary key
 * prefix `(project_id, toStartOfFifteenMinutes(ingested_at))`.
 */
export function buildLedgerBreakdownQueries(params: {
  prevFrom: Date;
  from: Date;
  to: Date;
}) {
  const prevFromSec = ceilToDateTimeSecond(params.prevFrom);
  const fromSec = ceilToDateTimeSecond(params.from);
  const toSec = ceilToDateTimeSecond(params.to);
  const db = getClickhouseKysely();

  const byEventType = db
    .selectFrom("billable_events")
    .select((eb) => [
      eb.ref("event_type").as("event_type"),
      uniqCombinedIf(eb.ref("event_id"), eb("ingested_at", ">=", fromSec)).as(
        "current_count",
      ),
      uniqCombinedIf(eb.ref("event_id"), eb("ingested_at", "<", fromSec)).as(
        "previous_count",
      ),
    ])
    .where("ingested_at", ">=", prevFromSec)
    .where("ingested_at", "<", toSec)
    .groupBy("event_type");

  const byEnvironment = db
    .selectFrom("billable_events")
    .select((eb) => [
      eb.ref("environment").as("environment"),
      uniqCombinedIf(
        tuple(eb.ref("event_type"), eb.ref("event_id")),
        eb("ingested_at", ">=", fromSec),
      ).as("current_count"),
      uniqCombinedIf(
        tuple(eb.ref("event_type"), eb.ref("event_id")),
        eb("ingested_at", "<", fromSec),
      ).as("previous_count"),
    ])
    .where("ingested_at", ">=", prevFromSec)
    .where("ingested_at", "<", toSec)
    .groupBy("environment")
    .orderBy(aliasRef("current_count"), "desc")
    .orderBy(aliasRef("previous_count"), "desc")
    .limit(MAX_ENVIRONMENTS_LIMIT);

  return { byEventType, byEnvironment };
}

async function getLedgerProjectUsageBreakdown(params: {
  projectId: string;
  prevFrom: Date;
  from: Date;
  to: Date;
  topNamesLimit: number;
}): Promise<ProjectUsageBreakdownResult> {
  const { projectId, prevFrom, from, to, topNamesLimit } = params;
  const granularity = getBillableUnitBucketGranularity(from, to);
  const buckets = getBillableUnitBucketStarts(from, to, granularity).map((b) =>
    b.toISOString(),
  );
  const ledgerQueries = buildLedgerBreakdownQueries({ prevFrom, from, to });
  const eventsQueries = buildEventsObservationBreakdownQueries({
    prevFrom,
    from,
    to,
    topNamesLimit,
  });

  const [
    timeSeriesRaw,
    eventTypeRows,
    environmentRows,
    observationTypeRows,
    observationNameRows,
    ledgerStart,
  ] = await Promise.all([
    getBillableUnitCountsByProjectAndBucket({
      projectIds: [projectId],
      from,
      to,
      granularity,
    }),
    queryClickhouseAst(ledgerQueries.byEventType, {
      projectId,
      tags: { route: "projectUsage.breakdown.ledgerTypes" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(ledgerQueries.byEnvironment, {
      projectId,
      tags: { route: "projectUsage.breakdown.ledgerEnvironments" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(eventsQueries.byObservationType, {
      projectId,
      tags: { route: "projectUsage.breakdown.observationTypes" },
      preferredClickhouseService: "EventsReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(eventsQueries.byObservationName, {
      projectId,
      tags: { route: "projectUsage.breakdown.observationNames" },
      preferredClickhouseService: "EventsReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    getBillableEventsLedgerStart(),
  ]);

  const timeSeriesRows: ProjectUsageTimeSeriesRow[] = timeSeriesRaw.map(
    (row) => ({
      bucket: row.bucket.toISOString(),
      unitType: row.eventType,
      count: row.count,
    }),
  );

  // Headline total equals the stacked time-series sum so it matches the
  // org-level Usage & Billing chart and daily threshold aggregation.
  const totalCurrent = timeSeriesRows.reduce((sum, row) => sum + row.count, 0);
  let totalPrevious = 0;
  let ledgerObservationCurrent = 0;
  let ledgerObservationPrevious = 0;

  const nonObservationTypes: Array<{
    key: string;
    label: string;
    category: string;
    currentCount: number;
    previousCount: number;
  }> = [];

  for (const row of eventTypeRows) {
    const currentCount = Number(row.current_count);
    const previousCount = Number(row.previous_count);
    totalPrevious += previousCount;

    if (row.event_type === "observation") {
      ledgerObservationCurrent += currentCount;
      ledgerObservationPrevious += previousCount;
    } else if (currentCount > 0 || previousCount > 0) {
      const eventType = row.event_type as BillableEventType;
      nonObservationTypes.push({
        key: row.event_type,
        label: BILLABLE_EVENT_TYPE_LABELS[eventType] ?? row.event_type,
        category: row.event_type,
        currentCount,
        previousCount,
      });
    }
  }

  const parsedObsTypes = observationTypeRows
    .map((row) => ({
      key: `observation:${row.type || "UNKNOWN"}`,
      label: formatObservationTypeLabel(row.type),
      category: "observation",
      currentCount: Number(row.current_count),
      previousCount: Number(row.previous_count),
    }))
    .filter((row) => row.currentCount > 0 || row.previousCount > 0);

  const hasEventsObservationBreakdown = parsedObsTypes.length > 0;
  const observationTypeItems = [...parsedObsTypes];
  if (
    !hasEventsObservationBreakdown &&
    (ledgerObservationCurrent > 0 || ledgerObservationPrevious > 0)
  ) {
    observationTypeItems.push({
      key: "observation",
      label: BILLABLE_EVENT_TYPE_LABELS.observation,
      category: "observation",
      currentCount: ledgerObservationCurrent,
      previousCount: ledgerObservationPrevious,
    });
  }
  const rawTypeItems = [...nonObservationTypes, ...observationTypeItems].sort(
    (a, b) =>
      b.currentCount - a.currentCount || b.previousCount - a.previousCount,
  );

  const typeShareDenominator = rawTypeItems.reduce(
    (sum, item) => sum + item.currentCount,
    0,
  );
  const byType = rawTypeItems.map((item) =>
    buildBreakdownItem({
      ...item,
      shareDenominator: typeShareDenominator,
    }),
  );

  const totalObservationsFromEvents = parsedObsTypes.reduce(
    (sum, item) => sum + item.currentCount,
    0,
  );
  const totalObservations = hasEventsObservationBreakdown
    ? totalObservationsFromEvents
    : ledgerObservationCurrent;

  const observationShareDenominator =
    totalCurrent > 0 ? totalCurrent : totalObservations;
  const byObservationNameItems = observationNameRows
    .map((row) => {
      const currentCount = Number(row.current_count);
      const previousCount = Number(row.previous_count);
      const obsType = row.type || "UNKNOWN";
      const displayName = row.name.trim() ? row.name : "(unnamed)";
      return buildBreakdownItem({
        key: `${obsType}:${row.name}`,
        label: displayName,
        category: obsType,
        currentCount,
        previousCount,
        shareDenominator: observationShareDenominator,
      });
    })
    .filter((item) => item.currentCount > 0);

  const envRowsFiltered = environmentRows
    .map((row) => ({
      key: row.environment,
      label: row.environment.trim() ? row.environment : "(unset)",
      currentCount: Number(row.current_count),
      previousCount: Number(row.previous_count),
    }))
    .filter((row) => row.currentCount > 0 || row.previousCount > 0);

  const envShareDenominator =
    totalCurrent > 0
      ? totalCurrent
      : envRowsFiltered.reduce((sum, row) => sum + row.currentCount, 0);
  const byEnvironment = envRowsFiltered.map((row) =>
    buildBreakdownItem({
      ...row,
      shareDenominator: envShareDenominator,
    }),
  );

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    previousFrom: prevFrom.toISOString(),
    previousTo: from.toISOString(),
    total: {
      currentCount: totalCurrent,
      previousCount: totalPrevious,
      delta: totalCurrent - totalPrevious,
      trendPercent: computeTrendPercent(totalCurrent, totalPrevious),
    },
    timeSeries: {
      granularity,
      buckets,
      rows: timeSeriesRows,
    },
    byType,
    byObservationName: {
      items: byObservationNameItems,
      totalObservations,
      limit: topNamesLimit,
    },
    byEnvironment,
    usageRecordedFrom: ledgerStart?.toISOString() ?? null,
    source: "ledger",
  };
}

function parseClickhouseUtcBucket(raw: string): string {
  // Date values arrive as "YYYY-MM-DD"; DateTime values as "YYYY-MM-DD HH:MM:SS".
  const iso = raw.includes(" ")
    ? `${raw.replace(" ", "T")}Z`
    : `${raw}T00:00:00.000Z`;
  return new Date(iso).toISOString();
}

function bucketExprForGranularity<
  T extends Parameters<typeof toStartOfHour>[0],
>(column: T, granularity: BillableUnitBucketGranularity) {
  switch (granularity) {
    case "hour":
      return toStartOfHour(column);
    case "day":
      return toDate(column);
    case "week":
      return toMonday(column);
    case "month":
      return toStartOfMonth(column);
  }
}

async function getLegacyProjectUsageBreakdown(params: {
  projectId: string;
  prevFrom: Date;
  from: Date;
  to: Date;
  topNamesLimit: number;
}): Promise<ProjectUsageBreakdownResult> {
  const { projectId, prevFrom, from, to, topNamesLimit } = params;
  const granularity = getBillableUnitBucketGranularity(from, to);
  const buckets = getBillableUnitBucketStarts(from, to, granularity).map((b) =>
    b.toISOString(),
  );
  const db = getClickhouseKysely();

  const traceBucketsQuery = db
    .selectFrom("traces")
    .select((eb) => [
      bucketExprForGranularity(eb.ref("timestamp"), granularity).as("bucket"),
      count().as("count"),
    ])
    .$call(withoutDedup(["traces"], LEGACY_USAGE_DEDUP_REASON))
    .where("timestamp", ">=", from)
    .where("timestamp", "<", to)
    .where("is_deleted", "=", literal(0))
    .groupBy(aliasRef("bucket"));

  const obsBucketsQuery = db
    .selectFrom("observations")
    .select((eb) => [
      bucketExprForGranularity(eb.ref("start_time"), granularity).as("bucket"),
      count().as("count"),
    ])
    .$call(withoutDedup(["observations"], LEGACY_USAGE_DEDUP_REASON))
    .where("start_time", ">=", from)
    .where("start_time", "<", to)
    .where("is_deleted", "=", literal(0))
    .groupBy(aliasRef("bucket"));

  const scoreBucketsQuery = db
    .selectFrom("scores")
    .select((eb) => [
      bucketExprForGranularity(eb.ref("timestamp"), granularity).as("bucket"),
      count().as("count"),
    ])
    .$call(withoutDedup(["scores"], LEGACY_USAGE_DEDUP_REASON))
    .where("timestamp", ">=", from)
    .where("timestamp", "<", to)
    .where("is_deleted", "=", literal(0))
    .where((eb) =>
      eb.or([
        eb(
          "data_type",
          "in",
          LISTABLE_SCORE_TYPES.map((t) => literal(t)),
        ),
        eb.and([
          eb("data_type", "=", literal("CORRECTION")),
          eb("created_at", ">=", CORRECTION_SCORES_BILLABLE_FROM),
        ]),
      ]),
    )
    .groupBy(aliasRef("bucket"));

  const tracesByEnvQuery = db
    .selectFrom("traces")
    .select((eb) => [
      eb.ref("environment").as("environment"),
      countIf(eb("timestamp", ">=", from)).as("current_count"),
      countIf(eb("timestamp", "<", from)).as("previous_count"),
    ])
    .$call(withoutDedup(["traces"], LEGACY_USAGE_DEDUP_REASON))
    .where("timestamp", ">=", prevFrom)
    .where("timestamp", "<", to)
    .where("is_deleted", "=", literal(0))
    .groupBy("environment")
    .limit(MAX_ENVIRONMENTS_LIMIT);

  const scoresByEnvQuery = db
    .selectFrom("scores")
    .select((eb) => [
      eb.ref("environment").as("environment"),
      countIf(eb("timestamp", ">=", from)).as("current_count"),
      countIf(eb("timestamp", "<", from)).as("previous_count"),
    ])
    .$call(withoutDedup(["scores"], LEGACY_USAGE_DEDUP_REASON))
    .where("timestamp", ">=", prevFrom)
    .where("timestamp", "<", to)
    .where("is_deleted", "=", literal(0))
    .where((eb) =>
      eb.or([
        eb(
          "data_type",
          "in",
          LISTABLE_SCORE_TYPES.map((t) => literal(t)),
        ),
        eb.and([
          eb("data_type", "=", literal("CORRECTION")),
          eb("created_at", ">=", CORRECTION_SCORES_BILLABLE_FROM),
        ]),
      ]),
    )
    .groupBy("environment")
    .limit(MAX_ENVIRONMENTS_LIMIT);

  const obsByTypeQuery = db
    .selectFrom("observations")
    .select((eb) => [
      eb.ref("type").as("type"),
      countIf(eb("start_time", ">=", from)).as("current_count"),
      countIf(eb("start_time", "<", from)).as("previous_count"),
    ])
    .$call(withoutDedup(["observations"], LEGACY_USAGE_DEDUP_REASON))
    .where("start_time", ">=", prevFrom)
    .where("start_time", "<", to)
    .where("is_deleted", "=", literal(0))
    .groupBy("type")
    .orderBy(aliasRef("current_count"), "desc")
    .limit(MAX_TYPES_LIMIT);

  const obsByEnvQuery = db
    .selectFrom("observations")
    .select((eb) => [
      eb.ref("environment").as("environment"),
      countIf(eb("start_time", ">=", from)).as("current_count"),
      countIf(eb("start_time", "<", from)).as("previous_count"),
    ])
    .$call(withoutDedup(["observations"], LEGACY_USAGE_DEDUP_REASON))
    .where("start_time", ">=", prevFrom)
    .where("start_time", "<", to)
    .where("is_deleted", "=", literal(0))
    .groupBy("environment")
    .limit(MAX_ENVIRONMENTS_LIMIT);

  const obsByNameQuery = db
    .selectFrom("observations")
    .select((eb) => [
      eb.ref("name").as("name"),
      eb.ref("type").as("type"),
      countIf(eb("start_time", ">=", from)).as("current_count"),
      countIf(eb("start_time", "<", from)).as("previous_count"),
    ])
    .$call(withoutDedup(["observations"], LEGACY_USAGE_DEDUP_REASON))
    .where("start_time", ">=", prevFrom)
    .where("start_time", "<", to)
    .where("is_deleted", "=", literal(0))
    .groupBy(["name", "type"])
    .having(aliasRef("current_count"), ">", literal(0))
    .orderBy(aliasRef("current_count"), "desc")
    .orderBy(aliasRef("previous_count"), "desc")
    .limit(topNamesLimit);

  const [
    traceBucketRows,
    obsBucketRows,
    scoreBucketRows,
    traceEnvRows,
    scoreEnvRows,
    obsTypeRows,
    obsEnvRows,
    obsNameRows,
  ] = await Promise.all([
    queryClickhouseAst(traceBucketsQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyTraceBuckets" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(obsBucketsQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyObsBuckets" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(scoreBucketsQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyScoreBuckets" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(tracesByEnvQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyTraces" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(scoresByEnvQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyScores" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(obsByTypeQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyObsTypes" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(obsByEnvQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyObsEnvs" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
    queryClickhouseAst(obsByNameQuery, {
      projectId,
      tags: { route: "projectUsage.breakdown.legacyObsNames" },
      preferredClickhouseService: "ReadOnly",
      clickhouseConfigs: { request_timeout: 60_000 },
    }),
  ]);

  const timeSeriesRows: ProjectUsageTimeSeriesRow[] = [
    ...traceBucketRows.map((row) => ({
      bucket: parseClickhouseUtcBucket(row.bucket),
      unitType: "trace" as const,
      count: Number(row.count),
    })),
    ...obsBucketRows.map((row) => ({
      bucket: parseClickhouseUtcBucket(row.bucket),
      unitType: "observation" as const,
      count: Number(row.count),
    })),
    ...scoreBucketRows.map((row) => ({
      bucket: parseClickhouseUtcBucket(row.bucket),
      unitType: "score" as const,
      count: Number(row.count),
    })),
  ];

  const envMap = new Map<string, { current: number; previous: number }>();
  const addEnv = (envName: string, current: number, previous: number) => {
    const existing = envMap.get(envName) ?? { current: 0, previous: 0 };
    existing.current += current;
    existing.previous += previous;
    envMap.set(envName, existing);
  };

  let traceCurrent = 0;
  let tracePrevious = 0;
  for (const row of traceEnvRows) {
    const c = Number(row.current_count);
    const p = Number(row.previous_count);
    traceCurrent += c;
    tracePrevious += p;
    addEnv(row.environment, c, p);
  }

  let scoreCurrent = 0;
  let scorePrevious = 0;
  for (const row of scoreEnvRows) {
    const c = Number(row.current_count);
    const p = Number(row.previous_count);
    scoreCurrent += c;
    scorePrevious += p;
    addEnv(row.environment, c, p);
  }

  for (const row of obsEnvRows) {
    addEnv(
      row.environment,
      Number(row.current_count),
      Number(row.previous_count),
    );
  }

  let obsCurrent = 0;
  let obsPrevious = 0;
  const rawTypeItems: Array<{
    key: string;
    label: string;
    category: string;
    currentCount: number;
    previousCount: number;
  }> = [];

  for (const row of obsTypeRows) {
    const c = Number(row.current_count);
    const p = Number(row.previous_count);
    obsCurrent += c;
    obsPrevious += p;
    if (c > 0 || p > 0) {
      rawTypeItems.push({
        key: `observation:${row.type || "UNKNOWN"}`,
        label: formatObservationTypeLabel(row.type),
        category: "observation",
        currentCount: c,
        previousCount: p,
      });
    }
  }

  if (traceCurrent > 0 || tracePrevious > 0) {
    rawTypeItems.push({
      key: "trace",
      label: BILLABLE_EVENT_TYPE_LABELS.trace,
      category: "trace",
      currentCount: traceCurrent,
      previousCount: tracePrevious,
    });
  }
  if (scoreCurrent > 0 || scorePrevious > 0) {
    rawTypeItems.push({
      key: "score",
      label: BILLABLE_EVENT_TYPE_LABELS.score,
      category: "score",
      currentCount: scoreCurrent,
      previousCount: scorePrevious,
    });
  }

  rawTypeItems.sort(
    (a, b) =>
      b.currentCount - a.currentCount || b.previousCount - a.previousCount,
  );

  const totalCurrent = traceCurrent + scoreCurrent + obsCurrent;
  const totalPrevious = tracePrevious + scorePrevious + obsPrevious;

  const byType = rawTypeItems.map((item) =>
    buildBreakdownItem({
      ...item,
      shareDenominator: totalCurrent,
    }),
  );

  const byObservationNameItems = obsNameRows
    .map((row) => {
      const currentCount = Number(row.current_count);
      const previousCount = Number(row.previous_count);
      const obsType = row.type || "UNKNOWN";
      const displayName = row.name.trim() ? row.name : "(unnamed)";
      return buildBreakdownItem({
        key: `${obsType}:${row.name}`,
        label: displayName,
        category: obsType,
        currentCount,
        previousCount,
        shareDenominator: totalCurrent,
      });
    })
    .filter((item) => item.currentCount > 0);

  const byEnvironment = [...envMap.entries()]
    .map(([envName, counts]) => ({
      key: envName,
      label: envName.trim() ? envName : "(unset)",
      currentCount: counts.current,
      previousCount: counts.previous,
    }))
    .filter((row) => row.currentCount > 0 || row.previousCount > 0)
    .sort(
      (a, b) =>
        b.currentCount - a.currentCount || b.previousCount - a.previousCount,
    )
    .map((row) =>
      buildBreakdownItem({
        ...row,
        shareDenominator: totalCurrent,
      }),
    );

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    previousFrom: prevFrom.toISOString(),
    previousTo: from.toISOString(),
    total: {
      currentCount: totalCurrent,
      previousCount: totalPrevious,
      delta: totalCurrent - totalPrevious,
      trendPercent: computeTrendPercent(totalCurrent, totalPrevious),
    },
    timeSeries: {
      granularity,
      buckets,
      rows: timeSeriesRows,
    },
    byType,
    byObservationName: {
      items: byObservationNameItems,
      totalObservations: obsCurrent,
      limit: topNamesLimit,
    },
    byEnvironment,
    usageRecordedFrom: null,
    source: "legacy",
  };
}

/**
 * Returns a project's billable-unit breakdown over `[from, to)` compared
 * against the immediately preceding window of equal length `[prevFrom, from)`:
 * - by event / observation type (traces, scores, facet summaries, and
 *   observation sub-types such as span, generation, event)
 * - by top N observation names
 * - by environment
 *
 * Each table is scanned once across `[prevFrom, to)` using its primary key
 * prefix and conditional aggregates (`uniqCombinedIf` / `countIf`).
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
  const end = new Date(Math.min(requestedTo.getTime(), Date.now()));
  if (end.getTime() <= from.getTime()) {
    throw new Error(
      `Usage range must end after it starts, got ${from.toISOString()} to ${end.toISOString()}`,
    );
  }

  const topNamesLimit = Math.min(
    MAX_TOP_NAMES_LIMIT,
    Math.max(1, Math.floor(params.topNamesLimit ?? DEFAULT_TOP_NAMES_LIMIT)),
  );
  const durationMs = end.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - durationMs);

  return writeMode === "legacy"
    ? getLegacyProjectUsageBreakdown({
        projectId,
        prevFrom,
        from,
        to: end,
        topNamesLimit,
      })
    : getLedgerProjectUsageBreakdown({
        projectId,
        prevFrom,
        from,
        to: end,
        topNamesLimit,
      });
}
