import {
  EvalTemplateType,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import {
  isTraceEvalsProcessingActive,
  logger,
  recordDistribution,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { getTopicsProcessingSampling } from "@langfuse/shared/topics/server";
import type { TraceTranscriptEvalRule } from "../../evaluation/observationEval/types";
import {
  getMatchingTranscriptRuleIds,
  prepareTranscriptDispatchRule,
  type TranscriptDispatchRule,
} from "../../evaluation/transcriptDispatchRules";

/** Validate persisted predicates once per batch, before matching observations. */
export async function prepareTraceDispatchRules(
  projectId: string,
  rules: TraceTranscriptEvalRule[],
): Promise<TranscriptDispatchRule[]> {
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
    if (!active) return [];
    const prepared = prepareTranscriptDispatchRule(projectId, rule);
    if (!prepared) return [];
    // Trace evals can admit traces beyond the Topics sample, so cap Topics
    // rules again here, before recording rule IDs.
    return topics
      ? { ...prepared, sampling: Math.min(prepared.sampling, topicsSampling) }
      : prepared;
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
    const ruleIds = getMatchingTranscriptRuleIds(
      observation,
      rules,
      observation.trace_id,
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
