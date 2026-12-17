import { JobConfigState, prisma } from "../../db";
import { TRACE_TRANSCRIPT_EVAL_TYPES } from "../../features/evals/traceTranscriptEval";
import { EvalTargetObject } from "../../features/evals/types";
import { withTimeout } from "../../utils/withTimeout";
import { logger } from "../logger";
import { redis } from "../redis/redis";
import { isSessionEvalsProjectEnabled } from "./sessionEvalsConfig";

// Rule saves delete the key; the TTL bounds a missed delete or a fill
// that read Postgres before a concurrent save committed.
const CACHE_TTL_SECONDS = 300;
// Ingestion awaits these lookups, so a slow or unreachable Postgres must not hold it.
const LOOKUP_TIMEOUT_MS = 2_000;
// After a failed lookup 0 is cached briefly, so an outage costs one slow
// lookup per project per window instead of one per batch.
const FAILURE_TTL_SECONDS = 30;
const CACHE_KEY_PREFIX = "langfuse:session-evals:processing-active";

const cacheKey = (projectId: string) => `${CACHE_KEY_PREFIX}:${projectId}`;

/** Active session rules with at least one unblocked evaluator that runs on a transcript. */
export function findActiveSessionRules(projectId: string) {
  return withTimeout(
    prisma.evaluationRule.findMany({
      where: {
        projectId,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        status: JobConfigState.ACTIVE,
        assignments: {
          some: {
            projectId,
            evaluator: {
              projectId,
              blockedAt: null,
              type: { in: [...TRACE_TRANSCRIPT_EVAL_TYPES] },
            },
          },
        },
      },
      select: { id: true, filter: true, sampling: true },
    }),
    LOOKUP_TIMEOUT_MS,
    "Session evals rule lookup timed out",
  );
}

/**
 * The share of the project's sessions that enter session recording: 0 unless
 * the project is on the session evals allowlist, otherwise the largest sampling
 * rate of its active session rules. The answer is cached in Redis.
 * A failed or timed-out lookup caches 0 briefly and propagates.
 */
export async function getSessionEvalsProcessingSampling(
  projectId: string,
): Promise<number> {
  if (!isSessionEvalsProjectEnabled(projectId)) return 0;
  const cached = await readCache(projectId);
  if (cached !== null) return cached;
  let rules: Awaited<ReturnType<typeof findActiveSessionRules>>;
  try {
    rules = await findActiveSessionRules(projectId);
  } catch (error) {
    // NX keeps an answer that a concurrent lookup cached in the meantime.
    await writeCache(projectId, 0, FAILURE_TTL_SECONDS, "NX");
    throw error;
  }
  // Rules sample on the same deterministic session value, so the largest rate admits every rule's sample.
  const sampling = Math.min(
    1,
    Math.max(0, ...rules.map((rule) => Number(rule.sampling))),
  );
  await writeCache(projectId, sampling, CACHE_TTL_SECONDS);
  return sampling;
}

/** Call after a committed change to the project's evaluation rules or evaluators. */
export async function invalidateSessionEvalsProcessingActive(
  projectId: string,
): Promise<void> {
  try {
    await redis?.del(cacheKey(projectId));
  } catch (error) {
    logger.warn("Failed to invalidate session evals processing state", {
      projectId,
      error,
    });
  }
}

async function readCache(projectId: string): Promise<number | null> {
  try {
    const cached = await redis?.get(cacheKey(projectId));
    const sampling =
      cached === null || cached === undefined ? NaN : Number(cached);
    return sampling >= 0 && sampling <= 1 ? sampling : null;
  } catch (error) {
    logger.warn("Failed to read cached session evals processing state", {
      projectId,
      error,
    });
    return null;
  }
}

async function writeCache(
  projectId: string,
  sampling: number,
  ttlSeconds: number,
  mode?: "NX",
): Promise<void> {
  const key = cacheKey(projectId);
  const value = String(sampling);
  try {
    await (mode
      ? redis?.set(key, value, "EX", ttlSeconds, mode)
      : redis?.set(key, value, "EX", ttlSeconds));
  } catch (error) {
    logger.warn("Failed to cache session evals processing state", {
      projectId,
      error,
    });
  }
}
