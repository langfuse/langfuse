import { JobConfigState, prisma, type Prisma } from "../../db";
import { EvalTargetObject } from "../../features/evals/types";
import { withTimeout } from "../../utils/withTimeout";
import { logger } from "../logger";
import { redis } from "../redis/redis";
import { getProjectTopicsPolicy } from "./organization-settings";

// Saves and pauses delete the key; the TTL bounds a missed delete or a fill
// that read Postgres before a concurrent save committed.
const CACHE_TTL_SECONDS = 300;
// Ingestion awaits this lookup, so a slow or unreachable Postgres must not hold it.
const LOOKUP_TIMEOUT_MS = 2_000;
// After a failed lookup the fallback answer is cached briefly, so an outage
// costs one slow lookup per project per window instead of one per batch. A
// project without a last known rate admits nothing, so a Postgres outage
// cannot admit every project's traces at once.
const FAILURE_TTL_SECONDS = 30;
const CACHE_KEY_PREFIX = "langfuse:topics:processing-active";

const cacheKey = (projectId: string) => `${CACHE_KEY_PREFIX}:${projectId}`;
// A failed lookup falls back to this copy, so an outage does not drop an active project's traces.
const LAST_KNOWN_TTL_SECONDS = 4 * 3600;
const lastKnownKey = (projectId: string) =>
  `${CACHE_KEY_PREFIX}:last-known:${projectId}`;

/** The project's Topics rule: a transcript rule whose evaluators are all facets. */
export function topicRuleWhere(
  projectId: string,
): Prisma.EvaluationRuleWhereInput {
  return {
    projectId,
    targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
    assignments: {
      some: {},
      every: { projectId, evaluator: { projectId, type: "FACET" } },
    },
  };
}

/**
 * The share of the project's new traces that enter trace dispatch for
 * Topics. A project with automatic processing on and all three models configured
 * uses the largest sampling rate among active rules with an unblocked facet.
 * Other projects return 0. Redis caches the result. A failed or timed-out
 * lookup returns the last known rate; without one it briefly caches 0 and
 * propagates.
 */
export async function getTopicsProcessingSampling(
  projectId: string,
): Promise<number> {
  const cached = await readCache(cacheKey(projectId));
  if (cached !== null) return cached;
  let sampling: number;
  try {
    sampling = await withTimeout(
      lookupProcessingSampling(projectId),
      LOOKUP_TIMEOUT_MS,
      "Topics processing state lookup timed out",
    );
  } catch (error) {
    const lastKnown = await readCache(lastKnownKey(projectId));
    await writeCache(cacheKey(projectId), lastKnown ?? 0, FAILURE_TTL_SECONDS);
    if (lastKnown === null) throw error;
    logger.warn(
      "Topics processing state lookup failed, keeping the last known sampling",
      { projectId, lastKnown, error },
    );
    return lastKnown;
  }
  await writeCache(cacheKey(projectId), sampling, CACHE_TTL_SECONDS);
  await writeCache(lastKnownKey(projectId), sampling, LAST_KNOWN_TTL_SECONDS);
  return sampling;
}

/** Whether any new traces of the project enter trace dispatch for Topics. */
export async function isTopicsProcessingActive(
  projectId: string,
): Promise<boolean> {
  return (await getTopicsProcessingSampling(projectId)) > 0;
}

/** Call after a committed change to the project's Topics config or rule. */
export async function invalidateTopicsProcessingActive(
  projectId: string,
): Promise<void> {
  // Separate commands: the keys can hash to different cluster slots, and one failed delete must not keep the other key.
  await Promise.all(
    [cacheKey(projectId), lastKnownKey(projectId)].map(async (key) => {
      try {
        await redis?.del(key);
      } catch (error) {
        logger.warn("Failed to invalidate Topics processing state", {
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
    logger.warn("Failed to read cached Topics processing state", {
      key,
      error,
    });
    return null;
  }
}

async function lookupProcessingSampling(projectId: string): Promise<number> {
  const [config, rules] = await Promise.all([
    findActiveTopicsConfig(projectId),
    findActiveTopicRules(projectId),
  ]);
  if (!config || rules.length === 0) return 0;
  const policy = await getProjectTopicsPolicy(projectId);
  const modelsAvailable = policy.managedByOrganization
    ? policy.modelsAvailable
    : config.summaryLlmApiKeyId &&
      config.summaryModel &&
      config.embeddingLlmApiKeyId &&
      config.embeddingModel &&
      config.clusteringLlmApiKeyId &&
      config.clusteringModel;
  if (!modelsAvailable) return 0;
  // Rules sample on the same deterministic trace-ID value, so the largest rate admits every rule's sample.
  const sampling = Math.max(...rules.map((rule) => Number(rule.sampling)));
  return Math.min(policy.maxSamplingRate ?? 1, Math.max(0, sampling));
}

function findActiveTopicsConfig(projectId: string) {
  return prisma.topicConfig.findFirst({
    where: { projectId, enabled: true, blockedAt: null },
    select: {
      summaryLlmApiKeyId: true,
      summaryModel: true,
      embeddingLlmApiKeyId: true,
      embeddingModel: true,
      clusteringLlmApiKeyId: true,
      clusteringModel: true,
    },
  });
}

function findActiveTopicRules(projectId: string) {
  return prisma.evaluationRule.findMany({
    where: {
      AND: [
        topicRuleWhere(projectId),
        {
          status: JobConfigState.ACTIVE,
          assignments: {
            some: { evaluator: { type: "FACET", blockedAt: null } },
          },
        },
      ],
    },
    select: { id: true, sampling: true },
  });
}

async function writeCache(
  key: string,
  sampling: number,
  ttlSeconds: number,
): Promise<void> {
  try {
    await redis?.set(key, String(sampling), "EX", ttlSeconds);
  } catch (error) {
    logger.warn("Failed to cache Topics processing state", {
      key,
      error,
    });
  }
}
