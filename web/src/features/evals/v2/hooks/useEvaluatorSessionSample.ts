import { useMemo } from "react";
import {
  EvalTargetObject,
  TRANSCRIPT_EVAL_COLUMN,
  toEvalVariables,
} from "@langfuse/shared";

import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { api } from "@/src/utils/api";

/** The transcript of the selected session while the setup targets sessions, keyed like the eval reads it. */
export function useEvaluatorSessionSample(projectId: string) {
  const selectedSession = useEvaluatorSetupStore(
    (state) => state.selectedSession,
  );
  const isSessionTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.SESSION_TRANSCRIPT,
  );
  const query = api.events.transcriptBySessionId.useQuery(
    {
      projectId,
      sessionId: selectedSession?.sessionId ?? "",
      timestamp: selectedSession?.timestamp ?? new Date(0),
    },
    { enabled: isSessionTarget && selectedSession !== null, staleTime: 60_000 },
  );
  const transcript = query.data?.transcript;
  const sourceObject = useMemo(
    () =>
      transcript
        ? { [TRANSCRIPT_EVAL_COLUMN]: toEvalVariables(transcript.threads) }
        : null,
    [transcript],
  );

  return {
    sourceObject,
    unavailableReason: query.data?.unavailableReason ?? null,
  };
}
