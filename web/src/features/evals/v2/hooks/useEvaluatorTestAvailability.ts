import { EvalTargetObject } from "@langfuse/shared";

import { applyFallbackDecisionModel } from "@/src/features/evals/v2/fns/evaluators/applyFallbackDecisionModel";
import { prepareEvaluatorDraft } from "@/src/features/evals/v2/fns/evaluators/prepareEvaluatorDraft";
import { getScoreOutputValidation } from "@/src/features/evals/v2/fns/scoreOutput/getScoreOutputValidation";
import { useEvaluatorSetupSample } from "@/src/features/evals/v2/hooks/useEvaluatorSetupSample";
import {
  useEvaluatorTraceSample,
  type TraceTranscriptUnavailableReason,
} from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useFallbackDecisionModel } from "@/src/features/evals/v2/hooks/useFallbackDecisionModel";
import { selectHasValidModel } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

const TRACE_TEST_UNAVAILABLE_MESSAGES: Record<
  TraceTranscriptUnavailableReason,
  string
> = {
  no_messages: "This trace has no messages to evaluate.",
  too_large: "This trace is too large to evaluate.",
  too_many_observations: "This trace is too large to evaluate.",
};

export function useEvaluatorTestAvailability(projectId: string) {
  const sampleObject = useEvaluatorSetupSample(projectId);
  const isTraceTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
  );
  const isSessionTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.SESSION_TRANSCRIPT,
  );
  const traceSample = useEvaluatorTraceSample(projectId);
  const selectedObservation = useEvaluatorSetupStore(
    (state) => state.selectedObservation,
  );
  const evaluatorType = useEvaluatorSetupStore((state) => state.type);
  const fallbackDecisionModel = useFallbackDecisionModel(
    projectId,
    evaluatorType === "DECISION_MODEL",
  );
  const definitionAvailable = useEvaluatorSetupStore((state) =>
    Boolean(
      prepareEvaluatorDraft(
        applyFallbackDecisionModel(state, fallbackDecisionModel),
      ).definition,
    ),
  );
  const scoreOutputReason = useEvaluatorSetupStore((state) =>
    state.type === "LLM_AS_JUDGE"
      ? getScoreOutputValidation(state.scoreOutput).reason
      : null,
  );
  const modelReason = useEvaluatorSetupStore((state) =>
    state.type === "LLM_AS_JUDGE" && !selectHasValidModel(state)
      ? "Select a model before running a test."
      : null,
  );

  if (isSessionTarget) {
    return "Tests on sessions are coming soon.";
  }
  if (scoreOutputReason) {
    return scoreOutputReason;
  }
  if (modelReason) {
    return modelReason;
  }
  if (!definitionAvailable) {
    return "Complete the evaluator before running a test.";
  }
  if (isTraceTarget) {
    if (!selectedObservation) return "Select a sample trace first.";
    if (traceSample.unavailableReason) {
      return TRACE_TEST_UNAVAILABLE_MESSAGES[traceSample.unavailableReason];
    }
    if (traceSample.error) {
      return `Couldn't load the selected trace: ${traceSample.error}`;
    }
    if (!traceSample.sourceObject) return "Loading the selected trace.";
    return null;
  }
  if (!selectedObservation) {
    return "Select a sample observation first.";
  }
  if (!sampleObject) {
    return "Loading the selected sample.";
  }
  return null;
}
