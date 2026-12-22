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

type TopicsProcessingGate = { sampling: number; requireFilter: boolean };
const inactive = { sampling: 0, requireFilter: false };

/**
 * The share of the project's new traces that enter trace dispatch for
 * Topics. A project with automatic processing on and all three models configured
 * uses the largest sampling rate among active rules with an unblocked facet.
 * Other projects return 0. Redis caches the result. A failed or timed-out
 * lookup returns the last known rate; without one it briefly caches 0 and
 * propagates.
 */
export async function getTopicsProcessingGate(
  projectId: string,
): Promise<TopicsProcessingGate> {
  const cached = await readCache(cacheKey(projectId));
  if (cached !== null) return cached;
  let gate: TopicsProcessingGate;
  try {
    gate = await withTimeout(
      lookupProcessingGate(projectId),
      LOOKUP_TIMEOUT_MS,
      "Topics processing state lookup timed out",
    );
  } catch (error) {
    const lastKnown = await readCache(lastKnownKey(projectId));
    await writeCache(
      cacheKey(projectId),
      lastKnown ?? inactive,
      FAILURE_TTL_SECONDS,
    );
    if (lastKnown === null) throw error;
    logger.warn(
      "Topics processing state lookup failed, keeping the last known sampling",
      { projectId, lastKnown, error },
    );
    return lastKnown;
  }
  await writeCache(cacheKey(projectId), gate, CACHE_TTL_SECONDS);
  await writeCache(lastKnownKey(projectId), gate, LAST_KNOWN_TTL_SECONDS);
  return gate;
}

export async function getTopicsProcessingSampling(
  projectId: string,
): Promise<number> {
  return (await getTopicsProcessingGate(projectId)).sampling;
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

// Keep the numeric wire format for unrestricted projects. Both gate reads
// share one cache entry, including when trace evals admit a larger sample.
const FILTER_REQUIRED = "filtered:";

async function readCache(key: string): Promise<TopicsProcessingGate | null> {
  try {
    const cached = await redis?.get(key);
    if (!cached) return null;
    const requireFilter = cached.startsWith(FILTER_REQUIRED);
    const sampling = Number(
      requireFilter ? cached.slice(FILTER_REQUIRED.length) : cached,
    );
    return sampling >= 0 && sampling <= 1 ? { sampling, requireFilter } : null;
  } catch (error) {
    logger.warn("Failed to read cached Topics processing state", {
      key,
      error,
    });
    return null;
  }
}

async function lookupProcessingGate(
  projectId: string,
): Promise<TopicsProcessingGate> {
  const [config, rules] = await Promise.all([
    findActiveTopicsConfig(projectId),
    findActiveTopicRules(projectId),
  ]);
  if (!config || rules.length === 0) return inactive;
  const policy = await getProjectTopicsPolicy(projectId);
  const modelsAvailable = policy.managedByOrganization
    ? policy.modelsAvailable
    : config.summaryLlmApiKeyId &&
      config.summaryModel &&
      config.embeddingLlmApiKeyId &&
      config.embeddingModel &&
      config.clusteringLlmApiKeyId &&
      config.clusteringModel;
  if (!modelsAvailable) return inactive;
  const { requireFilter, maxSampling } = policy;
  // Rules sample on the same deterministic trace-ID value, so the largest rate admits every rule's sample.
  const sampling = Math.max(
    0,
    ...rules
      .filter(
        (rule) =>
          !requireFilter ||
          (Array.isArray(rule.filter) && rule.filter.length > 0),
      )
      .map((rule) => Number(rule.sampling)),
  );
  return { sampling: Math.min(maxSampling ?? 1, sampling), requireFilter };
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
    select: { filter: true, sampling: true },
  });
}

async function writeCache(
  key: string,
  { sampling, requireFilter }: TopicsProcessingGate,
  ttlSeconds: number,
): Promise<void> {
  try {
    await redis?.set(
      key,
      `${requireFilter ? FILTER_REQUIRED : ""}${sampling}`,
      "EX",
      ttlSeconds,
    );
  } catch (error) {
    logger.warn("Failed to cache Topics processing state", {
      key,
      error,
    });
  }
}
