import { EvalTargetObject } from "@langfuse/shared";

import { useEvaluatorSessionSample } from "@/src/features/evals/v2/hooks/useEvaluatorSessionSample";
import { useEvaluatorSetupSample } from "@/src/features/evals/v2/hooks/useEvaluatorSetupSample";
import { useEvaluatorTraceSample } from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

/** The selected sample in the shape the prompt variables read for the test target. */
export function useEvaluatorPromptSample({
  projectId,
  timeRange,
}: {
  projectId: string;
  /** The sample time range, so a session preview reads the session the panel shows. */
  timeRange: AbsoluteTimeRange | null;
}) {
  const observationSample = useEvaluatorSetupSample(projectId);
  const traceSample = useEvaluatorTraceSample(projectId);
  const sessionSample = useEvaluatorSessionSample({ projectId, timeRange });
  const targetObject = useEvaluatorSetupStore((state) => state.targetObject);
  if (targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
    return traceSample.sourceObject;
  }
  if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
    return sessionSample.sourceObject;
  }
  return observationSample;
}
