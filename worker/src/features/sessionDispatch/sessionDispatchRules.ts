import {
  EvalTargetObject,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import {
  findActiveSessionRules,
  recordIncrement,
} from "@langfuse/shared/src/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "../evaluation/deterministicSampling";
import {
  matchTranscriptDispatchRuleIds,
  prepareTranscriptDispatchRule,
  type TranscriptDispatchRule,
} from "../evaluation/transcriptDispatchRules";

const MAX_SESSION_ID_LENGTH = 200;

/** Active session rules of the project, with predicates validated once per batch. */
export async function fetchSessionDispatchRules(
  projectId: string,
): Promise<TranscriptDispatchRule[]> {
  const rules = await findActiveSessionRules(projectId);
  return rules.flatMap(
    (rule) =>
      prepareTranscriptDispatchRule(
        projectId,
        rule,
        EvalTargetObject.SESSION_TRANSCRIPT,
      ) ?? [],
  );
}

/**
 * The session rules this observation selects for its session. All predicates
 * must match one observation; admission and every rule sample on the same
 * deterministic session value. Undefined when the session is not admitted.
 */
export function selectSessionDispatchRules(
  observation: ObservationEvalFilterFields,
  samplingRate: number,
  rules: TranscriptDispatchRule[],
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
  return {
    sessionId,
    ruleIds: matchTranscriptDispatchRuleIds(observation, rules, samplingValue),
  };
}
