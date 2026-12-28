import type { Cluster, Redis } from "ioredis";
import { redis as defaultRedis } from "../redis/redis";
import { logger } from "../logger";
import type {
  ActiveIngestionLimit,
  IngestionLimitCheckResult,
  IngestionLimitUsage,
  IngestionLimitWindow,
} from "./types";
import { buildIngestionLimitKeys, getIngestionLimitWindow } from "./windows";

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
  if (!limits || limits.length === 0) {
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

    let breached: {
      entry: ResolvedLimitEntry;
      currentUnits: number;
    } | null = null;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const currentUnits = counts[i];
      if (currentUnits >= entry.limit.limitValue) {
        if (
          !breached ||
          entry.window.retryAfterSeconds <
            breached.entry.window.retryAfterSeconds
        ) {
          breached = { entry, currentUnits };
        }
      }
    }

    if (breached) {
      return {
        allowed: false,
        breachedLimit: breached.entry.limit,
        currentUnits: breached.currentUnits,
        retryAfterSeconds: breached.entry.window.retryAfterSeconds,
        resetsAtIso: breached.entry.window.resetsAtIso,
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

/**
 * Increments active Redis ingestion limit counters (observations/scores via
 * INCRBY and distinct trace IDs via PFADD) in a single pipelined round-trip.
 */
export async function incrementIngestionLimits(
  limits: ActiveIngestionLimit[] | undefined,
  delta: { units: number; traceIds: string[] },
  options?: { redisClient?: RedisLike; now?: Date },
): Promise<void> {
  if (!limits || limits.length === 0) return;
  if (delta.units <= 0 && delta.traceIds.length === 0) return;

  const redisClient =
    options?.redisClient !== undefined ? options.redisClient : defaultRedis;
  if (!redisClient) return;

  const now = options?.now ?? new Date();
  const entries = resolveEntries(limits, now);

  try {
    const pipeline = redisClient.pipeline();
    for (const entry of entries) {
      if (delta.units > 0) {
        pipeline.incrby(entry.unitsKey, delta.units);
        pipeline.expireat(entry.unitsKey, entry.window.expireAtEpochSeconds);
      }
      if (delta.traceIds.length > 0) {
        pipeline.pfadd(entry.tracesKey, ...delta.traceIds);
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
