import {
  EvalTargetObject,
  JobConfigState,
  TRACE_TRANSCRIPT_EVAL_TYPES,
  withTimeout,
} from "@langfuse/shared";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import {
  isSessionEvalsProjectEnabled,
  logger,
  redis,
} from "@langfuse/shared/src/server";

// Rule saves do not clear this answer, so a rule change applies within the TTL.
const CACHE_TTL_SECONDS = 300;
// Ingestion awaits this lookup, so a slow or unreachable Postgres must not hold it.
const LOOKUP_TIMEOUT_MS = 2_000;
// After a failed lookup 0 is cached briefly, so an outage costs one slow
// lookup per project per window instead of one per batch.
const FAILURE_TTL_SECONDS = 30;
const CACHE_KEY_PREFIX = "langfuse:session-evals:processing-active";

const cacheKey = (projectId: string) => `${CACHE_KEY_PREFIX}:${projectId}`;

/** Active session rules with at least one unblocked evaluator that runs on a transcript. */
export const activeSessionRulesWhere = (projectId: string) =>
  ({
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
  }) satisfies Prisma.EvaluationRuleWhereInput;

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
  let sampling: number;
  try {
    sampling = await withTimeout(
      lookupProcessingSampling(projectId),
      LOOKUP_TIMEOUT_MS,
      "Session evals processing state lookup timed out",
    );
  } catch (error) {
    await writeCache(projectId, 0, FAILURE_TTL_SECONDS);
    throw error;
  }
  await writeCache(projectId, sampling, CACHE_TTL_SECONDS);
  return sampling;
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

async function lookupProcessingSampling(projectId: string): Promise<number> {
  const rules = await prisma.evaluationRule.findMany({
    where: activeSessionRulesWhere(projectId),
    select: { sampling: true },
  });
  if (rules.length === 0) return 0;
  // Rules sample on the same deterministic session value, so the largest rate admits every rule's sample.
  const sampling = Math.max(...rules.map((rule) => Number(rule.sampling)));
  return Math.min(1, Math.max(0, sampling));
}

async function writeCache(
  projectId: string,
  sampling: number,
  ttlSeconds: number,
): Promise<void> {
  try {
    await redis?.set(cacheKey(projectId), String(sampling), "EX", ttlSeconds);
  } catch (error) {
    logger.warn("Failed to cache session evals processing state", {
      projectId,
      error,
    });
  }
}
