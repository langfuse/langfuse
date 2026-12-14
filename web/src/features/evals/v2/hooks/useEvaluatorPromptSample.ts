import { EvalTargetObject } from "@langfuse/shared";

import { useEvaluatorSetupSample } from "@/src/features/evals/v2/hooks/useEvaluatorSetupSample";
import { useEvaluatorTraceSample } from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

/** The selected sample in the shape the prompt variables read for the test target. */
export function useEvaluatorPromptSample(projectId: string) {
  const observationSample = useEvaluatorSetupSample(projectId);
  const traceSample = useEvaluatorTraceSample(projectId);
  const isTraceTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
  );
  return isTraceTarget ? traceSample.sourceObject : observationSample;
}
