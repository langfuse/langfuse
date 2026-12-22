import {
  EvalTargetObject,
  JobConfigState,
  TRANSCRIPT_EVAL_TYPES,
  coerceLegacyEmptyMetadataFilters,
  evalFilterEmptyEqualsNullColumns,
  mapEventEvalFilterColumnIdToField,
  sessionTranscriptFilterDefinition,
  validateEvaluatorFiltersForTarget,
  type FilterState,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  InMemoryFilterService,
  hasNoEvalConfigsCache,
  logger,
  recordIncrement,
  setNoEvalConfigsCache,
} from "@langfuse/shared/src/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "../evaluation/deterministicSampling";

const MAX_SESSION_ID_LENGTH = 200;

type SessionDispatchRule = {
  id: string;
  projectId: string;
  filter: FilterState;
  sampling: number;
};

/** The session sampling rate and, when it is above 0, the batch's session rules. */
export type SessionEvalRules = {
  samplingRate: number;
  rules: Awaited<ReturnType<typeof fetchSessionEvalRules>>;
};

export const noSessionEvalRules: SessionEvalRules = {
  samplingRate: 0,
  rules: [],
};

/** Fetch active session rules with a runnable evaluator, caching their absence. */
export async function fetchSessionEvalRules(projectId: string) {
  if (await hasNoEvalConfigsCache(projectId, "sessionTranscriptBased")) {
    logger.debug(
      `Skipping session rule fetch - no rules cached for project ${projectId}`,
    );
    return [];
  }

  const rules = await prisma.evaluationRule.findMany({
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
            type: { in: [...TRANSCRIPT_EVAL_TYPES] },
          },
        },
      },
    },
    select: { id: true, projectId: true, filter: true, sampling: true },
  });

  if (rules.length === 0) {
    logger.debug(
      `No session eval rules found for project ${projectId}, caching`,
    );
    await setNoEvalConfigsCache(projectId, "sessionTranscriptBased");
  }
  return rules;
}

/** Validate persisted predicates once per batch, before matching observations. */
export function prepareSessionDispatchRules(
  projectId: string,
  rules: SessionEvalRules["rules"],
): SessionDispatchRule[] {
  return rules.flatMap((rule) => {
    if (rule.projectId !== projectId) return [];
    const validation = validateEvaluatorFiltersForTarget({
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      filter: coerceLegacyEmptyMetadataFilters(rule.filter),
    });
    if (!validation.isValid) {
      logger.warn("Skipping session rule with unsupported filters", {
        projectId,
        ruleId: rule.id,
        issues: validation.issues,
      });
      return [];
    }

    return [
      {
        id: rule.id,
        projectId,
        sampling: Number(rule.sampling),
        filter: validation.validatedFilters.map((filter) => {
          const column = sessionTranscriptFilterDefinition.columns.find(
            (column) =>
              column.id === filter.column ||
              column.name === filter.column ||
              column.aliases?.includes(filter.column),
          )!;
          // SQL-compatible string options on tags mean array membership in memory.
          return filter.type === "stringOptions" &&
            column.type === "arrayOptions"
            ? { ...filter, column: column.id, type: "arrayOptions" as const }
            : { ...filter, column: column.id };
        }),
      },
    ];
  });
}

/**
 * The session rules this observation selects for its session. All predicates
 * must match one observation; admission and every rule sample on the same
 * deterministic session value. Undefined when the session is not admitted.
 */
export function selectSessionDispatchRules(
  observation: ObservationEvalFilterFields,
  samplingRate: number,
  rules: SessionDispatchRule[],
): { sessionId: string; ruleIds: string[] } | undefined {
  const sessionId = observation.session_id;
  if (!sessionId) return undefined;
  if (sessionId.length > MAX_SESSION_ID_LENGTH) {
    recordIncrement("langfuse.session_dispatch.skipped_spans", 1, {
      reason: "session_id_too_long",
    });
    return undefined;
  }

  const samplingValue = getDeterministicSamplingValue(
    JSON.stringify([observation.project_id, sessionId]),
  );
  if (!shouldSampleEvaluation({ samplingValue, samplingRate })) {
    return undefined;
  }

  const ruleIds = rules
    .filter(
      (rule) =>
        rule.projectId === observation.project_id &&
        InMemoryFilterService.evaluateFilter(
          observation,
          rule.filter,
          mapEventEvalFilterColumnIdToField,
          { emptyEqualsNullColumns: evalFilterEmptyEqualsNullColumns },
        ) &&
        shouldSampleEvaluation({ samplingValue, samplingRate: rule.sampling }),
    )
    .map((rule) => rule.id);
  return { sessionId, ruleIds };
}
