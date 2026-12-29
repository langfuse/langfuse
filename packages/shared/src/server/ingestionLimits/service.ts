import type { Cluster, Redis } from "ioredis";
import { redis as defaultRedis } from "../redis/redis";
import { env } from "../../env";
import { logger } from "../logger";
import { eventTypes, type IngestionEventType } from "../ingestion/types";
import type {
  ActiveIngestionLimit,
  IngestionLimitCheckResult,
  IngestionLimitUsage,
  IngestionLimitWindow,
} from "./types";
import { buildIngestionLimitKeys, getIngestionLimitWindow } from "./windows";

/** Whether the organization is on the deployment's ingestion limits allowlist. */
export function isIngestionLimitsEnabled(orgId: string): boolean {
  return env.LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST.includes(
    orgId,
  );
}

type RedisLike = Redis | Cluster | null;

type ResolvedLimitEntry = {
  limit: ActiveIngestionLimit;
  window: IngestionLimitWindow;
  unitsKey: string;
  tracesKey: string;
};

function resolveEntries(
  limits: ActiveIngestionLimit[],
  now: Date,
): ResolvedLimitEntry[] {
  return limits.map((limit) => {
    const window = getIngestionLimitWindow(limit.interval, now);
    const { unitsKey, tracesKey } = buildIngestionLimitKeys({
      orgId: limit.orgId,
      projectId: limit.projectId,
      metric: limit.metric,
      interval: limit.interval,
      windowKey: window.windowKey,
    });
    return { limit, window, unitsKey, tracesKey };
  });
}

async function readCurrentCounts(
  entries: ResolvedLimitEntry[],
  redisClient: Redis | Cluster,
): Promise<number[]> {
  // Single pipelined round-trip: one MGET for all integer unit counters plus
  // one single-key PFCOUNT per HLL key (never multi-key PFCOUNT, which unions).
  const pipeline = redisClient.pipeline();
  pipeline.mget(...entries.map((e) => e.unitsKey));
  for (const entry of entries) {
    pipeline.pfcount(entry.tracesKey);
  }

  const results = await pipeline.exec();
  if (!results || results.length !== entries.length + 1) {
    throw new Error("Unexpected Redis pipeline response for ingestion limits");
  }

  const [mgetErr, mgetValues] = results[0];
  if (mgetErr) throw mgetErr;
  const rawUnits = Array.isArray(mgetValues) ? mgetValues : [];

  return entries.map((_, index) => {
    const units = Number(rawUnits[index] ?? 0);
    const [pfErr, pfValue] = results[index + 1];
    if (pfErr) throw pfErr;
    const traces = Number(pfValue ?? 0);
    return (
      (Number.isFinite(units) ? units : 0) +
      (Number.isFinite(traces) ? traces : 0)
    );
  });
}

/**
 * Checks all active ingestion limits for a request in a single pipelined Redis
 * round-trip. Fails open on Redis errors to avoid dropping customer telemetry
 * during transient Redis outages.
 */
export async function checkIngestionLimits(
  limits: ActiveIngestionLimit[] | undefined,
  options?: { redisClient?: RedisLike; now?: Date },
): Promise<IngestionLimitCheckResult> {
  if (
    !limits ||
    limits.length === 0 ||
    !isIngestionLimitsEnabled(limits[0].orgId)
  ) {
    return { allowed: true };
  }

  const redisClient =
    options?.redisClient !== undefined ? options.redisClient : defaultRedis;
  if (!redisClient) {
    return { allowed: true };
  }

  const now = options?.now ?? new Date();
  const entries = resolveEntries(limits, now);

  try {
    const counts = await readCurrentCounts(entries, redisClient);

    const breached = entries
      .map((entry, index) => ({ ...entry, currentUnits: counts[index] }))
      .filter((entry) => entry.currentUnits >= entry.limit.limitValue);

    if (breached.length > 0) {
      // Requests stay blocked until the last breached window resets, so that is
      // the window clients are told to wait for.
      const last = breached.reduce((a, b) =>
        b.window.retryAfterSeconds > a.window.retryAfterSeconds ? b : a,
      );
      return {
        allowed: false,
        breachedLimits: breached.map(({ limit, window }) => ({
          limit,
          windowKey: window.windowKey,
          retryAfterSeconds: window.retryAfterSeconds,
          resetsAtIso: window.resetsAtIso,
        })),
        breachedLimit: last.limit,
        currentUnits: last.currentUnits,
        retryAfterSeconds: last.window.retryAfterSeconds,
        resetsAtIso: last.window.resetsAtIso,
      };
    }

    return { allowed: true };
  } catch (error) {
    logger.error("Error checking ingestion limits in Redis; failing open", {
      error,
      orgId: limits[0]?.orgId,
    });
    return { allowed: true };
  }
}

const UNCOUNTED_EVENT_TYPES: ReadonlySet<IngestionEventType["type"]> = new Set([
  eventTypes.TRACE_CREATE, // counted through its trace ID
  eventTypes.DATASET_RUN_ITEM_CREATE,
  eventTypes.SDK_LOG,
  // Updates change an observation that its create event already counted.
  eventTypes.SPAN_UPDATE,
  eventTypes.GENERATION_UPDATE,
  eventTypes.OBSERVATION_UPDATE,
]);

/** Billable units created by a batch of legacy ingestion events. */
export function countBillableEvents(events: IngestionEventType[]): {
  units: number;
  traceIds: string[];
} {
  const units = events.filter(
    (event) => !UNCOUNTED_EVENT_TYPES.has(event.type),
  ).length;
  const traceIds = events.flatMap((event) => {
    if (event.type === eventTypes.TRACE_CREATE) return event.body.id ?? [];
    if (
      event.type === eventTypes.SCORE_CREATE ||
      event.type === eventTypes.DATASET_RUN_ITEM_CREATE ||
      event.type === eventTypes.SDK_LOG
    ) {
      return [];
    }
    return event.body.traceId ?? [];
  });

  return { units, traceIds: [...new Set(traceIds)] };
}

/**
 * Increments active Redis ingestion limit counters (observations/scores via
 * INCRBY and distinct trace IDs via PFADD) in a single pipelined round-trip.
 */
export async function incrementIngestionLimits(
  limits: ActiveIngestionLimit[] | undefined,
  delta: { projectId: string; units: number; traceIds: string[] },
  options?: { redisClient?: RedisLike; now?: Date },
): Promise<void> {
  if (
    !limits ||
    limits.length === 0 ||
    !isIngestionLimitsEnabled(limits[0].orgId)
  )
    return;
  if (delta.units <= 0 && delta.traceIds.length === 0) return;

  const redisClient =
    options?.redisClient !== undefined ? options.redisClient : defaultRedis;
  if (!redisClient) return;

  const now = options?.now ?? new Date();
  const entries = resolveEntries(limits, now);
  // Billing counts a trace once per project, so organization counters must keep
  // the same trace ID in two projects apart.
  const traceMembers = delta.traceIds.map(
    (traceId) => `${delta.projectId}:${traceId}`,
  );

  try {
    const pipeline = redisClient.pipeline();
    for (const entry of entries) {
      if (delta.units > 0) {
        pipeline.incrby(entry.unitsKey, delta.units);
        pipeline.expireat(entry.unitsKey, entry.window.expireAtEpochSeconds);
      }
      if (delta.traceIds.length > 0) {
        pipeline.pfadd(entry.tracesKey, ...traceMembers);
        pipeline.expireat(entry.tracesKey, entry.window.expireAtEpochSeconds);
      }
    }
    await pipeline.exec();
  } catch (error) {
    logger.error("Error incrementing ingestion limits in Redis", {
      error,
      orgId: limits[0]?.orgId,
    });
  }
}

/**
 * Reads live usage for a list of configured limits directly from Redis so the
 * UI matches hot-path enforcement 1:1.
 */
export async function getIngestionLimitsUsage(
  limits: ActiveIngestionLimit[],
  options?: { redisClient?: RedisLike; now?: Date },
): Promise<IngestionLimitUsage[]> {
  if (limits.length === 0) return [];

  const now = options?.now ?? new Date();
  const entries = resolveEntries(limits, now);
  const redisClient =
    options?.redisClient !== undefined ? options.redisClient : defaultRedis;

  if (!redisClient) {
    return entries.map((entry) => ({
      limitId: entry.limit.id,
      currentUnits: 0,
      resetsAtIso: entry.window.resetsAtIso,
    }));
  }

  try {
    const counts = await readCurrentCounts(entries, redisClient);
    return entries.map((entry, index) => ({
      limitId: entry.limit.id,
      currentUnits: counts[index] ?? 0,
      resetsAtIso: entry.window.resetsAtIso,
    }));
  } catch (error) {
    logger.error("Error reading ingestion limit usage from Redis", {
      error,
      orgId: limits[0]?.orgId,
    });
    return entries.map((entry) => ({
      limitId: entry.limit.id,
      currentUnits: 0,
      resetsAtIso: entry.window.resetsAtIso,
    }));
  }
}
