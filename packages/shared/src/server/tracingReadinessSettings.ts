import { z } from "zod";
import { prisma } from "../db";
import type { Prisma } from "../db";
import { logger } from "./logger";
import { redis } from "./redis/redis";

// The minimum stays at least 2x the 30 s dispatch interval so event batches of
// one trace are not dispatched separately. The maximum stays below the 2 h
// pending TTL, after which idle traces are dropped before dispatch. The DB does
// not enforce these, so every write goes through this schema.
export const TRACE_IDLE_MS_MIN = 60_000;
export const TRACE_IDLE_MS_MAX = 3_600_000;
// Sessions share the trace minimum. The maximum is the 2 h pending TTL minus one
// 60 s dispatch interval, the cap the worker already applies to trace idle time.
export const SESSION_IDLE_MS_MIN = 60_000;
export const SESSION_IDLE_MS_MAX = 7_140_000;

// Cache fills do not replace saved values. A failed cache write can leave a
// previous value until it expires.
const CACHE_TTL_SECONDS = 300;
const CACHE_KEY_PREFIX = "langfuse:tracing-readiness-settings";

export const tracingReadinessSettingsSchema = z.object({
  traceIdleMs: z
    .number()
    .int()
    .min(TRACE_IDLE_MS_MIN)
    .max(TRACE_IDLE_MS_MAX)
    .nullable(),
  sessionIdleMs: z
    .number()
    .int()
    .min(SESSION_IDLE_MS_MIN)
    .max(SESSION_IDLE_MS_MAX)
    .nullable(),
});

export type TracingReadinessSettings = z.infer<
  typeof tracingReadinessSettingsSchema
>;

// Entries are shared across releases: unknown fields are stripped and a missing
// sessionIdleMs reads as null. Writes skip it, since .partial() keeps defaults.
const cachedSettingsSchema = tracingReadinessSettingsSchema.extend({
  sessionIdleMs:
    tracingReadinessSettingsSchema.shape.sessionIdleMs.default(null),
});

const settingsSelect = { traceIdleMs: true, sessionIdleMs: true } as const;

const cacheKey = (projectId: string) => `${CACHE_KEY_PREFIX}:${projectId}`;

/**
 * Null fields mean the deployment default; a project without a row has all
 * nulls. Served from Redis when cached; Postgres errors propagate.
 */
export async function getTracingReadinessSettings(
  projectId: string,
): Promise<TracingReadinessSettings> {
  const cached = await readCache(projectId);
  if (cached) return cached;

  const row = await prisma.tracingReadinessSettings.findUnique({
    where: { projectId },
    select: settingsSelect,
  });
  const settings = validStoredSettings(projectId, row);
  try {
    await redis?.set(
      cacheKey(projectId),
      JSON.stringify(settings),
      "EX",
      CACHE_TTL_SECONDS,
      "NX",
    );
  } catch (error) {
    logger.warn("Failed to cache tracing readiness settings", {
      projectId,
      error,
    });
  }
  return settings;
}

/** Writes only the given fields; the others keep their stored values. */
export async function saveTracingReadinessSettings(
  projectId: string,
  settings: Partial<TracingReadinessSettings>,
  { userId = null }: { userId?: string | null } = {},
): Promise<TracingReadinessSettings> {
  const saved = await writeTracingReadinessSettings(
    prisma,
    projectId,
    settings,
    userId,
  );
  await cacheTracingReadinessSettings(projectId, saved);
  return saved;
}

export async function writeTracingReadinessSettings(
  tx: Prisma.TransactionClient,
  projectId: string,
  settings: Partial<TracingReadinessSettings>,
  userId: string | null = null,
): Promise<TracingReadinessSettings> {
  const data = tracingReadinessSettingsSchema.partial().parse(settings);
  const row = await tx.tracingReadinessSettings.upsert({
    where: { projectId },
    create: { projectId, ...data, createdBy: userId, updatedBy: userId },
    update: { ...data, updatedBy: userId },
    select: settingsSelect,
  });
  return validStoredSettings(projectId, row);
}

export async function cacheTracingReadinessSettings(
  projectId: string,
  saved: TracingReadinessSettings,
): Promise<void> {
  try {
    await redis?.set(
      cacheKey(projectId),
      JSON.stringify(saved),
      "EX",
      CACHE_TTL_SECONDS,
    );
  } catch (error) {
    logger.warn("Failed to cache saved tracing readiness settings", {
      projectId,
      error,
    });
  }
}

/** An out-of-bounds stored field falls back to the default on its own. */
function validStoredSettings(
  projectId: string,
  row: { traceIdleMs: number | null; sessionIdleMs: number | null } | null,
): TracingReadinessSettings {
  const { shape } = tracingReadinessSettingsSchema;
  const traceIdleMs = shape.traceIdleMs.safeParse(row?.traceIdleMs ?? null);
  const sessionIdleMs = shape.sessionIdleMs.safeParse(
    row?.sessionIdleMs ?? null,
  );
  if (!traceIdleMs.success || !sessionIdleMs.success) {
    logger.warn("Invalid stored idle time, using the default", {
      projectId,
      traceIdleMs: row?.traceIdleMs,
      sessionIdleMs: row?.sessionIdleMs,
    });
  }
  return {
    traceIdleMs: traceIdleMs.data ?? null,
    sessionIdleMs: sessionIdleMs.data ?? null,
  };
}

async function readCache(
  projectId: string,
): Promise<TracingReadinessSettings | null> {
  try {
    const cached = await redis?.get(cacheKey(projectId));
    if (!cached) return null;
    const parsed = cachedSettingsSchema.safeParse(JSON.parse(cached));
    return parsed.success ? parsed.data : null;
  } catch (error) {
    logger.warn("Failed to read cached tracing readiness settings", {
      projectId,
      error,
    });
    return null;
  }
}
