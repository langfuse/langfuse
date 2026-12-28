import type { ObservationEvalFilterFields } from "@langfuse/shared";
import type { SessionTranscriptEvalRule } from "../../evaluation/observationEval/types";
import {
  getMatchingTranscriptRuleIds,
  prepareTranscriptDispatchRule,
  type TranscriptDispatchRule,
} from "../../evaluation/transcriptDispatchRules";

/** Validate persisted predicates once per batch, before matching observations. */
export function prepareSessionDispatchRules(
  projectId: string,
  rules: SessionTranscriptEvalRule[],
): TranscriptDispatchRule[] {
  return rules.flatMap(
    (rule) => prepareTranscriptDispatchRule(projectId, rule) ?? [],
  );
}

/**
 * All predicates must match one observation; selection applies to its session.
 * Rules sample on the value that admitted the session, so a rule's sample stays
 * within admitted sessions.
 */
export function getMatchingSessionDispatchRuleIds(
  observation: ObservationEvalFilterFields,
  sessionId: string,
  rules: TranscriptDispatchRule[],
): string[] {
  return getMatchingTranscriptRuleIds(observation, rules, sessionId);
}
