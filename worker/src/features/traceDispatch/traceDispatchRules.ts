import {
  EvalTargetObject,
  coerceLegacyEmptyMetadataFilters,
  EvalTemplateType,
  mapEventEvalFilterColumnIdToField,
  evalFilterEmptyEqualsNullColumns,
  traceTranscriptFilterDefinition,
  validateEvaluatorFiltersForTarget,
  type FilterState,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import {
  InMemoryFilterService,
  isTraceEvalsProcessingActive,
  logger,
  recordDistribution,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { getTopicsProcessingSampling } from "@langfuse/shared/topics/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "../evaluation/deterministicSampling";
import type { TraceTranscriptEvalRule } from "../evaluation/observationEval/types";

type TraceDispatchRule = {
  id: string;
  projectId: string;
  filter: FilterState;
  sampling: number;
};

/** Validate persisted predicates once per batch, before matching observations. */
export async function prepareTraceDispatchRules(
  projectId: string,
  rules: TraceTranscriptEvalRule[],
): Promise<TraceDispatchRule[]> {
  const needsTopics = (rule: TraceTranscriptEvalRule) =>
    rule.assignments.every(
      (assignment) => assignment.evaluator.type === EvalTemplateType.FACET,
    );
  const [topicsSampling, traceEvalsActive] = await Promise.all([
    rules.some(needsTopics)
      ? getTopicsProcessingSampling(projectId).catch((error) => {
          logger.warn("Failed to check Topics availability for trace rules", {
            projectId,
            error,
          });
          return 0;
        })
      : 0,
    rules.some((rule) => !needsTopics(rule))
      ? isTraceEvalsProcessingActive(projectId).catch((error) => {
          logger.warn(
            "Failed to check trace evals availability for trace rules",
            { projectId, error },
          );
          return false;
        })
      : false,
  ]);

  return rules.flatMap((rule) => {
    // Facet-only rules belong to Topics; every other rule runs trace evals.
    const topics = needsTopics(rule);
    const active = topics ? topicsSampling > 0 : traceEvalsActive;
    if (rule.projectId !== projectId || !active) {
      return [];
    }
    const validation = validateEvaluatorFiltersForTarget({
      targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      filter: coerceLegacyEmptyMetadataFilters(rule.filter),
    });
    if (!validation.isValid) {
      logger.warn("Skipping trace rule with unsupported filters", {
        projectId,
        ruleId: rule.id,
        issues: validation.issues,
      });
      return [];
    }

    // Trace evals can admit traces beyond the Topics sample, so cap Topics
    // rules again here, before recording rule IDs.
    const sampling = Number(rule.sampling);
    return [
      {
        id: rule.id,
        projectId,
        sampling: topics ? Math.min(sampling, topicsSampling) : sampling,
        filter: validation.validatedFilters.map((filter) => {
          const column = traceTranscriptFilterDefinition.columns.find(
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

/** All predicates must match one observation; selection applies to its trace. */
export function getMatchingTraceDispatchRuleIds(
  observation: ObservationEvalFilterFields,
  rules: TraceDispatchRule[],
): string[] {
  const startedAt = performance.now();
  let outcome = "error";
  try {
    const samplingValue = getDeterministicSamplingValue(observation.trace_id);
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
          shouldSampleEvaluation({
            samplingValue,
            samplingRate: rule.sampling,
          }),
      )
      .map((rule) => rule.id);
    outcome = ruleIds.length > 0 ? "selected" : "not_selected";
    return ruleIds;
  } finally {
    recordIncrement("langfuse.trace_dispatch.filter_outcomes", 1, { outcome });
    recordDistribution(
      "langfuse.trace_dispatch.filter_duration_ms",
      performance.now() - startedAt,
      { outcome, unit: "milliseconds" },
    );
  }
}
