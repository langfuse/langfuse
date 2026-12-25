import { JobConfigState, prisma, type Prisma } from "../../db";
import { EvalTargetObject } from "../../features/evals/types";
import {
  createProcessingGate,
  maxRuleSampling,
} from "../evals/createProcessingGate";
import { getProjectTopicsPolicy } from "./organization-settings";

const gate = createProcessingGate({
  label: "Topics",
  cacheKeyPrefix: "langfuse:topics:processing-active",
  lookupSampling: lookupProcessingSampling,
});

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
export function getTopicsProcessingSampling(
  projectId: string,
): Promise<number> {
  return gate.getSampling(projectId);
}

/** Whether any new traces of the project enter trace dispatch for Topics. */
export async function isTopicsProcessingActive(
  projectId: string,
): Promise<boolean> {
  return (await getTopicsProcessingSampling(projectId)) > 0;
}

/** Call after a committed change to the project's Topics config or rule. */
export function invalidateTopicsProcessingActive(
  projectId: string,
): Promise<void> {
  return gate.invalidate(projectId);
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
  return Math.min(policy.maxSamplingRate ?? 1, maxRuleSampling(rules));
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
