import {
  EvalTemplateType,
  EvalTargetObject,
  JobConfigState,
  coerceLegacyEmptyMetadataFilters,
  normalizeEvaluationRuleTarget,
  type FilterState,
  type ObservationEvalTargetObject,
} from "@langfuse/shared";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import {
  logger,
  hasNoEvalConfigsCache,
  setNoEvalConfigsCache,
} from "@langfuse/shared/src/server";
import type {
  ObservationEvalRule,
  SessionTranscriptEvalRule,
  TraceTranscriptEvalRule,
} from "./observationEval/types";

export type EvalRules = {
  observationRules: ObservationEvalRule[];
  traceTranscriptRules: TraceTranscriptEvalRule[];
  sessionTranscriptRules: SessionTranscriptEvalRule[];
};

const evaluatorTypes: EvalTemplateType[] = [
  EvalTemplateType.LLM_AS_JUDGE,
  EvalTemplateType.CODE,
  EvalTemplateType.DECISION_MODEL,
];

/** Fetch active observation rules, including transcript rules when requested. */
export async function fetchEvalRules(
  projectId: string,
  {
    includeTraceTranscriptRules = false,
    includeSessionTranscriptRules = false,
  }: {
    includeTraceTranscriptRules?: boolean;
    includeSessionTranscriptRules?: boolean;
  } = {},
): Promise<EvalRules> {
  const rules: EvalRules = {
    observationRules: [],
    traceTranscriptRules: [],
    sessionTranscriptRules: [],
  };
  // Keep the observation cache key so older deployments still invalidate it.
  // Transcript absence is cached separately and cannot suppress observation evals.
  const [hasNoObservationRules, hasNoTranscriptRules, hasNoSessionRules] =
    await Promise.all([
      hasNoEvalConfigsCache(projectId, "eventBased"),
      includeTraceTranscriptRules
        ? hasNoEvalConfigsCache(projectId, "traceTranscriptBased")
        : false,
      includeSessionTranscriptRules
        ? hasNoEvalConfigsCache(projectId, "sessionTranscriptBased")
        : false,
    ]);
  const shouldFetchTranscriptRules =
    includeTraceTranscriptRules && !hasNoTranscriptRules;
  const shouldFetchSessionRules =
    includeSessionTranscriptRules && !hasNoSessionRules;
  if (
    hasNoObservationRules &&
    !shouldFetchTranscriptRules &&
    !shouldFetchSessionRules
  ) {
    logger.debug(
      `Skipping eval rule fetch - no rules cached for project ${projectId}`,
    );
    return rules;
  }

  const evaluatorAssignments = {
    projectId,
    evaluator: {
      projectId,
      blockedAt: null,
      type: { in: evaluatorTypes },
    },
  };
  // Facet-only trace transcript rules are Topics rules; no other target runs facets.
  const evaluatorAssignmentsWithFacets = {
    ...evaluatorAssignments,
    evaluator: {
      ...evaluatorAssignments.evaluator,
      type: { in: [...evaluatorTypes, EvalTemplateType.FACET] },
    },
  };

  const targets: Prisma.EvaluationRuleWhereInput[] = [];
  if (!hasNoObservationRules) {
    targets.push({
      targetObject: {
        in: [EvalTargetObject.EVENT, EvalTargetObject.EXPERIMENT],
      },
      assignments: { some: evaluatorAssignments },
    });
  }
  if (shouldFetchTranscriptRules) {
    targets.push({
      targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      assignments: { some: evaluatorAssignmentsWithFacets },
    });
  }
  if (shouldFetchSessionRules) {
    targets.push({
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      assignments: { some: evaluatorAssignments },
    });
  }

  const rows = await prisma.evaluationRule.findMany({
    where: {
      projectId,
      status: JobConfigState.ACTIVE,
      // Only rules with runnable assignments should prevent negative caching.
      OR: targets,
    },
    select: {
      id: true,
      projectId: true,
      filter: true,
      sampling: true,
      status: true,
      targetObject: true,
      assignments: {
        where: shouldFetchTranscriptRules
          ? evaluatorAssignmentsWithFacets
          : evaluatorAssignments,
        select: {
          id: true,
          evaluatorId: true,
          variableMapping: true,
          evaluator: { select: { id: true, projectId: true, type: true } },
        },
      },
    },
  });

  // The select returns facet assignments when trace transcript rules are fetched.
  const withoutFacets = (assignments: (typeof rows)[number]["assignments"]) =>
    assignments.filter((assignment) =>
      evaluatorTypes.includes(assignment.evaluator.type),
    );
  for (const rule of rows) {
    const filter = coerceLegacyEmptyMetadataFilters(rule.filter) as FilterState;
    if (rule.targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
      rules.traceTranscriptRules.push({
        ...rule,
        ruleId: rule.id,
        targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
        filter,
      });
    } else if (rule.targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
      rules.sessionTranscriptRules.push({
        ...rule,
        ruleId: rule.id,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        filter,
        assignments: withoutFacets(rule.assignments),
      });
    } else {
      rules.observationRules.push({
        ...rule,
        ruleId: rule.id,
        // Experiment rules schedule their root observation through the same filter path.
        ...normalizeEvaluationRuleTarget({
          targetObject: rule.targetObject as ObservationEvalTargetObject,
          filter,
        }),
        assignments: withoutFacets(rule.assignments),
      });
    }
  }

  if (!hasNoObservationRules && rules.observationRules.length === 0) {
    logger.debug(
      `No observation eval rules found for project ${projectId}, caching`,
    );
    await setNoEvalConfigsCache(projectId, "eventBased");
  }
  if (shouldFetchTranscriptRules && rules.traceTranscriptRules.length === 0) {
    logger.debug(
      `No transcript eval rules found for project ${projectId}, caching`,
    );
    await setNoEvalConfigsCache(projectId, "traceTranscriptBased");
  }
  if (shouldFetchSessionRules && rules.sessionTranscriptRules.length === 0) {
    logger.debug(
      `No session eval rules found for project ${projectId}, caching`,
    );
    await setNoEvalConfigsCache(projectId, "sessionTranscriptBased");
  }

  logger.debug(`Found ${rows.length} eval rules for project ${projectId}`);
  return rules;
}
