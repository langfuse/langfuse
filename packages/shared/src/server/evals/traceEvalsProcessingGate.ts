import { JobConfigState, prisma } from "../../db";
import { TRACE_TRANSCRIPT_EVAL_TYPES } from "../../features/evals/traceTranscriptEval";
import { EvalTargetObject } from "../../features/evals/types";
import { withTimeout } from "../../utils/withTimeout";
import { logger } from "../logger";
import { redis } from "../redis/redis";

// Rule saves delete the key; the TTL bounds a missed delete or a fill
// that read Postgres before a concurrent save committed.
const CACHE_TTL_SECONDS = 300;
// Ingestion awaits this lookup, so a slow or unreachable Postgres must not hold it.
const LOOKUP_TIMEOUT_MS = 2_000;
// After a failed lookup the fallback answer is cached briefly, so an outage
// costs one slow lookup per project per window instead of one per batch.
const FAILURE_TTL_SECONDS = 30;
const CACHE_KEY_PREFIX = "langfuse:trace-evals:processing-active";

const cacheKey = (projectId: string) => `${CACHE_KEY_PREFIX}:${projectId}`;
// A failed lookup falls back to this copy, so an outage does not drop an active project's traces.
const LAST_KNOWN_TTL_SECONDS = 4 * 3600;
const lastKnownKey = (projectId: string) =>
  `${CACHE_KEY_PREFIX}:last-known:${projectId}`;

/**
 * The share of the project's new traces that enter trace-batch processing for
 * trace evals: the largest sampling rate of the active transcript rules that
 * run at least one judge or decision-model evaluator that is not blocked;
 * otherwise 0. The answer is cached in Redis.
 * A failed or timed-out lookup returns the last known rate; without one it
 * caches 0 briefly and propagates.
 */
export async function getTraceEvalsProcessingSampling(
  projectId: string,
): Promise<number> {
  const cached = await readCache(cacheKey(projectId));
  if (cached !== null) return cached;
  let sampling: number;
  try {
    sampling = await withTimeout(
      lookupProcessingSampling(projectId),
      LOOKUP_TIMEOUT_MS,
      "Trace evals processing state lookup timed out",
    );
  } catch (error) {
    const lastKnown = await readCache(lastKnownKey(projectId));
    await writeCache(cacheKey(projectId), lastKnown ?? 0, FAILURE_TTL_SECONDS);
    if (lastKnown === null) throw error;
    logger.warn(
      "Trace evals processing state lookup failed, keeping the last known sampling",
      { projectId, lastKnown, error },
    );
    return lastKnown;
  }
  await writeCache(cacheKey(projectId), sampling, CACHE_TTL_SECONDS);
  await writeCache(lastKnownKey(projectId), sampling, LAST_KNOWN_TTL_SECONDS);
  return sampling;
}

/** Whether any new traces of the project enter trace-batch processing for trace evals. */
export async function isTraceEvalsProcessingActive(
  projectId: string,
): Promise<boolean> {
  return (await getTraceEvalsProcessingSampling(projectId)) > 0;
}

/** Call after a committed change to the project's evaluation rules or evaluators. */
export async function invalidateTraceEvalsProcessingActive(
  projectId: string,
): Promise<void> {
  // Separate commands: the keys can hash to different cluster slots, and one failed delete must not keep the other key.
  await Promise.all(
    [cacheKey(projectId), lastKnownKey(projectId)].map(async (key) => {
      try {
        await redis?.del(key);
      } catch (error) {
        logger.warn("Failed to invalidate trace evals processing state", {
          key,
          error,
        });
      }
    }),
  );
}

async function readCache(key: string): Promise<number | null> {
  try {
    const cached = await redis?.get(key);
    const sampling =
      cached === null || cached === undefined ? NaN : Number(cached);
    return sampling >= 0 && sampling <= 1 ? sampling : null;
  } catch (error) {
    logger.warn("Failed to read cached trace evals processing state", {
      key,
      error,
    });
    return null;
  }
}

async function lookupProcessingSampling(projectId: string): Promise<number> {
  const rules = await prisma.evaluationRule.findMany({
    where: {
      projectId,
      targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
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
    select: { sampling: true },
  });
  if (rules.length === 0) return 0;
  // Rules sample on the same deterministic trace-ID value, so the largest rate admits every rule's sample.
  const sampling = Math.max(...rules.map((rule) => Number(rule.sampling)));
  return Math.min(1, Math.max(0, sampling));
}

async function writeCache(
  key: string,
  sampling: number,
  ttlSeconds: number,
): Promise<void> {
  try {
    await redis?.set(key, String(sampling), "EX", ttlSeconds);
  } catch (error) {
    logger.warn("Failed to cache trace evals processing state", {
      key,
      error,
    });
  }
}
