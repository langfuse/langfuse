import {
  EvalTargetObject,
  EvalTemplateType,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import {
  isTraceEvalsProcessingActive,
  logger,
  recordDistribution,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { isTopicsProcessingActive } from "@langfuse/shared/topics/server";
import { getDeterministicSamplingValue } from "../evaluation/deterministicSampling";
import {
  matchTranscriptDispatchRuleIds,
  prepareTranscriptDispatchRule,
  type TranscriptDispatchRule,
} from "../evaluation/transcriptDispatchRules";
import type { TraceTranscriptEvalRule } from "../evaluation/observationEval/types";

/** Validate persisted predicates once per batch, before matching observations. */
export async function prepareTraceDispatchRules(
  projectId: string,
  rules: TraceTranscriptEvalRule[],
): Promise<TranscriptDispatchRule[]> {
  const needsTopics = (rule: TraceTranscriptEvalRule) =>
    rule.assignments.every(
      (assignment) => assignment.evaluator.type === EvalTemplateType.FACET,
    );
  const [topicsActive, traceEvalsActive] = await Promise.all([
    rules.some(needsTopics)
      ? isTopicsProcessingActive(projectId).catch((error) => {
          logger.warn("Failed to check Topics availability for trace rules", {
            projectId,
            error,
          });
          return false;
        })
      : false,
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
    const active = needsTopics(rule) ? topicsActive : traceEvalsActive;
    if (rule.projectId !== projectId || !active) {
      return [];
    }
    return (
      prepareTranscriptDispatchRule(
        projectId,
        rule,
        EvalTargetObject.TRACE_TRANSCRIPT,
      ) ?? []
    );
  });
}

/** All predicates must match one observation; selection applies to its trace. */
export function getMatchingTraceDispatchRuleIds(
  observation: ObservationEvalFilterFields,
  rules: TranscriptDispatchRule[],
): string[] {
  const startedAt = performance.now();
  let outcome = "error";
  try {
    const ruleIds = matchTranscriptDispatchRuleIds(
      observation,
      rules,
      getDeterministicSamplingValue(observation.trace_id),
    );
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
