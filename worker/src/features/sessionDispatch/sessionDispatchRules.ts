import {
  EvalTargetObject,
  coerceLegacyEmptyMetadataFilters,
  evalFilterEmptyEqualsNullColumns,
  mapEventEvalFilterColumnIdToField,
  sessionTranscriptFilterDefinition,
  validateEvaluatorFiltersForTarget,
  type FilterState,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import { InMemoryFilterService, logger } from "@langfuse/shared/src/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "../evaluation/deterministicSampling";
import type { SessionTranscriptEvalRule } from "../evaluation/observationEval/types";

type SessionDispatchRule = {
  id: string;
  projectId: string;
  filter: FilterState;
  sampling: number;
};

/** Validate persisted predicates once per batch, before matching observations. */
export function prepareSessionDispatchRules(
  projectId: string,
  rules: SessionTranscriptEvalRule[],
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
 * All predicates must match one observation; selection applies to its session.
 * Rules sample on the value that admitted the session, so a rule's sample stays
 * within admitted sessions.
 */
export function getMatchingSessionDispatchRuleIds(
  observation: ObservationEvalFilterFields,
  sessionId: string,
  rules: SessionDispatchRule[],
): string[] {
  const samplingValue = getDeterministicSamplingValue(sessionId);
  return rules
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
}
