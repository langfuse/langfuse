import { EvalTargetObject } from "@langfuse/shared";

import { applyFallbackDecisionModel } from "@/src/features/evals/v2/fns/evaluators/applyFallbackDecisionModel";
import { prepareEvaluatorDraft } from "@/src/features/evals/v2/fns/evaluators/prepareEvaluatorDraft";
import { getScoreOutputValidation } from "@/src/features/evals/v2/fns/scoreOutput/getScoreOutputValidation";
import { useEvaluatorSessionSample } from "@/src/features/evals/v2/hooks/useEvaluatorSessionSample";
import { useEvaluatorSetupSample } from "@/src/features/evals/v2/hooks/useEvaluatorSetupSample";
import {
  useEvaluatorTraceSample,
  type TraceTranscriptUnavailableReason,
} from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useFallbackDecisionModel } from "@/src/features/evals/v2/hooks/useFallbackDecisionModel";
import { selectHasValidModel } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

const TRACE_TEST_UNAVAILABLE_MESSAGES: Record<
  TraceTranscriptUnavailableReason,
  string
> = {
  no_messages: "This trace has no messages to evaluate.",
  too_large: "This trace is too large to evaluate.",
  too_many_observations: "This trace is too large to evaluate.",
};

const SESSION_TEST_UNAVAILABLE_MESSAGES: Record<
  NonNullable<
    ReturnType<typeof useEvaluatorSessionSample>["unavailableReason"]
  >,
  string
> = {
  no_messages: "This session has no messages to evaluate.",
  too_large: "This session is too large to evaluate.",
  too_many_observations: "This session has too many observations to evaluate.",
};

export function useEvaluatorTestAvailability({
  projectId,
  sessionWindow,
}: {
  projectId: string;
  /** The session sample's window, so a session test runs on the session the panel shows. */
  sessionWindow: AbsoluteTimeRange;
}) {
  const sampleObject = useEvaluatorSetupSample(projectId);
  const isTraceTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
  );
  const isSessionTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.SESSION_TRANSCRIPT,
  );
  const traceSample = useEvaluatorTraceSample(projectId);
  const sessionSample = useEvaluatorSessionSample({
    projectId,
    sessionWindow,
  });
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

  if (scoreOutputReason) {
    return scoreOutputReason;
  }
  if (modelReason) {
    return modelReason;
  }
  if (!definitionAvailable) {
    return "Complete the evaluator before running a test.";
  }
  if (isSessionTarget) {
    if (sessionSample.error) {
      return `Couldn't load the sample session: ${sessionSample.error}`;
    }
    if (!sessionSample.session) {
      return sessionSample.sessionsPending
        ? "Loading sample sessions."
        : "Select a sample session first.";
    }
    if (sessionSample.unavailableReason) {
      return SESSION_TEST_UNAVAILABLE_MESSAGES[sessionSample.unavailableReason];
    }
    if (!sessionSample.sourceObject) return "Loading the selected session.";
    return null;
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
