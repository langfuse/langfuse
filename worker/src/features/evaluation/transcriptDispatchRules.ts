import {
  EvalTargetObject,
  coerceLegacyEmptyMetadataFilters,
  evalFilterEmptyEqualsNullColumns,
  mapEventEvalFilterColumnIdToField,
  sessionTranscriptFilterDefinition,
  traceTranscriptFilterDefinition,
  validateEvaluatorFiltersForTarget,
  type FilterState,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import { InMemoryFilterService, logger } from "@langfuse/shared/src/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "./deterministicSampling";
import type {
  SessionTranscriptEvalRule,
  TraceTranscriptEvalRule,
} from "./observationEval/types";

export type TranscriptDispatchRule = {
  id: string;
  projectId: string;
  filter: FilterState;
  sampling: number;
};

const transcriptTargets = {
  [EvalTargetObject.TRACE_TRANSCRIPT]: {
    label: "trace",
    filterDefinition: traceTranscriptFilterDefinition,
  },
  [EvalTargetObject.SESSION_TRANSCRIPT]: {
    label: "session",
    filterDefinition: sessionTranscriptFilterDefinition,
  },
};

/**
 * Validate a persisted rule's predicates once per batch, before matching
 * observations. Returns undefined for another project's rule or unsupported
 * filters.
 */
export function prepareTranscriptDispatchRule(
  projectId: string,
  rule: TraceTranscriptEvalRule | SessionTranscriptEvalRule,
): TranscriptDispatchRule | undefined {
  if (rule.projectId !== projectId) return undefined;
  const { label, filterDefinition } = transcriptTargets[rule.targetObject];
  const validation = validateEvaluatorFiltersForTarget({
    targetObject: rule.targetObject,
    filter: coerceLegacyEmptyMetadataFilters(rule.filter),
  });
  if (!validation.isValid) {
    logger.warn(`Skipping ${label} rule with unsupported filters`, {
      projectId,
      ruleId: rule.id,
      issues: validation.issues,
    });
    return undefined;
  }

  return {
    id: rule.id,
    projectId,
    sampling: Number(rule.sampling),
    filter: validation.validatedFilters.map((filter) => {
      const column = filterDefinition.columns.find(
        (column) =>
          column.id === filter.column ||
          column.name === filter.column ||
          column.aliases?.includes(filter.column),
      )!;
      // SQL-compatible string options on tags mean array membership in memory.
      return filter.type === "stringOptions" && column.type === "arrayOptions"
        ? { ...filter, column: column.id, type: "arrayOptions" as const }
        : { ...filter, column: column.id };
    }),
  };
}

/**
 * The IDs of the rules whose predicates all match this one observation and
 * whose sample contains `samplingId`, the trace or session ID the rules select.
 */
export function getMatchingTranscriptRuleIds(
  observation: ObservationEvalFilterFields,
  rules: TranscriptDispatchRule[],
  samplingId: string,
): string[] {
  const samplingValue = getDeterministicSamplingValue(samplingId);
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
