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
import { shouldSampleEvaluation } from "./deterministicSampling";

export type TranscriptDispatchRule = {
  id: string;
  projectId: string;
  filter: FilterState;
  sampling: number;
};

const transcriptTargets = {
  [EvalTargetObject.TRACE_TRANSCRIPT]: {
    kind: "trace",
    filterDefinition: traceTranscriptFilterDefinition,
  },
  [EvalTargetObject.SESSION_TRANSCRIPT]: {
    kind: "session",
    filterDefinition: sessionTranscriptFilterDefinition,
  },
} as const;

/** Validate a persisted rule's predicates for in-memory matching; undefined skips the rule. */
export function prepareTranscriptDispatchRule(
  projectId: string,
  rule: { id: string; filter: unknown; sampling: unknown },
  targetObject: keyof typeof transcriptTargets,
): TranscriptDispatchRule | undefined {
  const { kind, filterDefinition } = transcriptTargets[targetObject];
  const validation = validateEvaluatorFiltersForTarget({
    targetObject,
    filter: coerceLegacyEmptyMetadataFilters(rule.filter),
  });
  if (!validation.isValid) {
    logger.warn(`Skipping ${kind} rule with unsupported filters`, {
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

/** IDs of the rules whose predicates all match one observation and whose sampling admits `samplingValue`. */
export function matchTranscriptDispatchRuleIds(
  observation: ObservationEvalFilterFields,
  rules: TranscriptDispatchRule[],
  samplingValue: number,
): string[] {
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
