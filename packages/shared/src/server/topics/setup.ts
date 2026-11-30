import type { z } from "zod";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { LangfuseNotFoundError } from "../../errors/NotFoundError";
import { invalidateProjectEvalConfigCaches } from "../evalJobConfigCache";
import {
  topicsAutomaticProcessingSchema,
  topicsSetupSchema,
  type TopicRule,
} from "../../topics";
import {
  checkStoredTopicsModels,
  prepareTopicsModelSettings,
  writeTopicsModelSettings,
} from "./model-config";
import { JobConfigState, prisma, type Prisma } from "../../db";
import {
  cacheTracingReadinessSettings,
  writeTracingReadinessSettings,
} from "../tracingReadinessSettings";
import {
  ensureDefaultTopicFacets,
  listTopicRules,
  lockProjectTopicRule,
  writeTopicRule,
  type TopicRuleInput,
} from "./postgres";
import {
  invalidateTopicsProcessingActive,
  topicRuleWhere,
} from "./processing-gate";

/**
 * One Topics setup: models, the four built-in facets, and optionally a rule.
 * Rule fields are written to the rule named by `ruleId`, or to a new rule
 * without one; a save without rule fields never changes a rule. It keeps the
 * stored automatic-processing state, pause and sampling rate. Returns the
 * written rule, or null for a settings-only save.
 */
export async function saveTopicsSetup(
  projectId: string,
  input: z.input<typeof topicsSetupSchema>,
  userId: string | null = null,
): Promise<TopicRule | null> {
  const setup = topicsSetupSchema.parse(input);
  const rules = await listTopicRules(projectId);
  const existing = setup.ruleId
    ? rules.find((rule) => rule.id === setup.ruleId)
    : undefined;
  if (setup.ruleId && !existing)
    throw new LangfuseNotFoundError("Topic rule not found in this project.");
  const sendsRuleFields =
    setup.facets !== undefined ||
    setup.customFacetIds !== undefined ||
    setup.filter !== undefined;
  // Settings saves models and idle time only, so only setup creates a rule.
  const writesRule = Boolean(existing) || sendsRuleFields;
  if (writesRule && !setup.facets)
    throw new InvalidRequestError("Choose the facets for the Topics rule.");
  const filter = setup.filter ?? existing?.filter ?? [];

  const facets = await ensureDefaultTopicFacets(projectId);
  const facetIdByName = new Map(
    facets
      .filter((facet) => facet.isBuiltIn)
      .map((facet) => [facet.name, facet.id]),
  );
  const facetIds = (setup.facets ?? []).flatMap((facet) => {
    if (!facet.enabled) return [];
    const id = facetIdByName.get(facet.name);
    if (!id)
      throw new InvalidRequestError(
        `Built-in facet ${facet.name} was not created.`,
      );
    return [id];
  });
  facetIds.push(...(setup.customFacetIds ?? []));
  // The test calls hit the network, so they run before the transaction.
  const models = await prepareTopicsModelSettings(projectId, {
    summary: setup.summary,
    embedding: setup.embedding,
    embeddingDimensions: setup.embeddingDimensions,
    clustering: setup.clustering,
  });
  if (!writesRule) {
    await writeModelsAndReadiness(
      projectId,
      userId,
      models,
      setup.traceIdleMs,
      () => Promise.resolve(null),
    );
    return null;
  }
  return saveTopicRuleAndModels(
    {
      id: existing?.id,
      // A concurrent first setup updates the rule it created instead of adding one.
      firstRule: rules.length === 0,
      name: existing ? undefined : setup.name,
      projectId,
      userId,
      filter,
      facetIds,
    },
    models,
    setup.traceIdleMs,
  );
}

/**
 * Writes the rule and the model settings together: a failed model write must
 * not leave a rule without models, and a failed rule write must not enable them.
 */
export async function saveTopicRuleAndModels(
  rule: TopicRuleInput,
  models: Parameters<typeof writeTopicsModelSettings>[1],
  traceIdleMs: number,
): Promise<TopicRule> {
  return writeModelsAndReadiness(
    rule.projectId,
    rule.userId ?? null,
    models,
    traceIdleMs,
    (tx) => writeTopicRule(tx, rule),
  );
}

async function writeModelsAndReadiness<T>(
  projectId: string,
  userId: string | null,
  models: Parameters<typeof writeTopicsModelSettings>[1],
  traceIdleMs: number,
  writeRule: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const saved = await prisma.$transaction(async (tx) => {
    const saved = await writeRule(tx);
    await writeTopicsModelSettings(projectId, models, { userId, tx });
    await writeTracingReadinessSettings(tx, projectId, { traceIdleMs }, userId);
    return saved;
  });
  await cacheTracingReadinessSettings(projectId, { traceIdleMs });
  await invalidateProjectEvalConfigCaches(projectId);
  return saved;
}

/**
 * Turns automatic processing of new traces on or off. Turning it on requires all
 * three stored models and re-tests them after a pause, while leaving paused
 * rules paused until explicitly re-activated. Turning it off with
 * `pauseRules: true` pauses every active topic rule in the project. Either
 * direction clears a pause. Sampling is written only to the rule named by
 * `ruleId`.
 */
function requireTargetRule(rules: TopicRule[], ruleId?: string) {
  if (rules.length === 0)
    throw new InvalidRequestError(
      "Save the Topics setup in Configure Topics first.",
    );
  if (!ruleId) return undefined;
  const rule = rules.find((item) => item.id === ruleId);
  if (!rule)
    throw new LangfuseNotFoundError("Topic rule not found in this project.");
  return rule;
}

async function pauseActiveTopicRules(
  tx: Prisma.TransactionClient,
  projectId: string,
  rules: TopicRule[],
) {
  const activeBefore = rules.filter((item) => item.enabled !== false);
  if (activeBefore.length === 0) return [];
  await tx.evaluationRule.updateMany({
    where: {
      ...topicRuleWhere(projectId),
      id: { in: activeBefore.map((item) => item.id) },
      status: JobConfigState.ACTIVE,
    },
    data: { status: JobConfigState.INACTIVE },
  });
  return activeBefore;
}

async function applyTopicsAutomaticProcessing(
  tx: Prisma.TransactionClient,
  projectId: string,
  input: {
    enabled: boolean;
    ruleId?: string;
    sampling?: number;
    pauseRules: boolean;
    userId: string | null;
  },
) {
  await lockProjectTopicRule(tx, projectId);
  const rulesBefore = await listTopicRules(projectId, { tx });
  const ruleBefore = requireTargetRule(rulesBefore, input.ruleId);

  await tx.topicConfig.update({
    where: { projectId },
    data: {
      enabled: input.enabled,
      blockedAt: null,
      blockReason: null,
      blockMessage: null,
      updatedBy: input.userId,
    },
  });

  const activeBefore =
    !input.enabled && input.pauseRules
      ? await pauseActiveTopicRules(tx, projectId, rulesBefore)
      : [];
  const samplingChanged = Boolean(
    ruleBefore &&
    input.sampling !== undefined &&
    input.sampling !== ruleBefore.sampling,
  );
  if (ruleBefore && samplingChanged)
    await tx.evaluationRule.update({
      where: { ...topicRuleWhere(projectId), id: ruleBefore.id },
      data: { sampling: input.sampling },
    });

  const needsRefresh = activeBefore.length > 0 || samplingChanged;
  const rulesAfterById = new Map(
    (needsRefresh ? await listTopicRules(projectId, { tx }) : rulesBefore).map(
      (item) => [item.id, item],
    ),
  );

  return {
    ruleBefore: ruleBefore ?? null,
    ruleAfter: ruleBefore
      ? (rulesAfterById.get(ruleBefore.id) ?? ruleBefore)
      : null,
    pausedRules: activeBefore.map((before) => ({
      before,
      after: rulesAfterById.get(before.id) ?? { ...before, enabled: false },
    })),
  };
}

export async function setTopicsAutomaticProcessing(
  projectId: string,
  input: z.input<typeof topicsAutomaticProcessingSchema>,
  userId: string | null = null,
): Promise<{
  ruleBefore: TopicRule | null;
  ruleAfter: TopicRule | null;
  pausedRules: Array<{ before: TopicRule; after: TopicRule }>;
}> {
  const {
    enabled,
    ruleId,
    sampling,
    pauseRules = false,
  } = topicsAutomaticProcessingSchema.parse(input);
  if (sampling !== undefined && !ruleId)
    throw new InvalidRequestError(
      "Choose the Topics rule whose sample rate changes.",
    );
  const config = await prisma.topicConfig.findUnique({ where: { projectId } });
  if (!config)
    throw new InvalidRequestError(
      "Save the Topics setup in Configure Topics first.",
    );
  if (enabled) await checkStoredTopicsModels(config);

  const result = await prisma.$transaction((tx) =>
    applyTopicsAutomaticProcessing(tx, projectId, {
      enabled,
      ruleId,
      sampling,
      pauseRules,
      userId,
    }),
  );
  if (result.pausedRules.length > 0) {
    await invalidateProjectEvalConfigCaches(projectId);
  } else {
    await invalidateTopicsProcessingActive(projectId);
  }
  return result;
}
