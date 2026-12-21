import { useMemo } from "react";
import {
  EvalTargetObject,
  TRANSCRIPT_EVAL_COLUMN,
  toEvalVariables,
} from "@langfuse/shared";

import {
  selectSessionSample,
  useEvaluatorSessionSamples,
} from "@/src/features/evals/v2/hooks/useEvaluatorSessionSamples";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { api } from "@/src/utils/api";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

/**
 * The session the test panel shows while the setup targets sessions, and its
 * transcript keyed like the eval reads it. Reads the panel's session list with
 * the same session window and filter, so both resolve to the same session.
 */
export function useEvaluatorSessionSample({
  projectId,
  sessionWindow,
}: {
  projectId: string;
  sessionWindow: AbsoluteTimeRange;
}) {
  const pickedSessionId = useEvaluatorSetupStore(
    (state) => state.selectedSession?.sessionId ?? null,
  );
  const filter = useEvaluatorSetupStore((state) => state.sessionSampleFilter);
  const isSessionTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.SESSION_TRANSCRIPT,
  );
  const sessionSamples = useEvaluatorSessionSamples({
    projectId,
    sessionWindow,
    filter,
    enabled: isSessionTarget,
  });
  const selectedSession = selectSessionSample(
    sessionSamples.data ?? [],
    pickedSessionId,
  );
  const query = api.events.transcriptBySessionId.useQuery(
    {
      projectId,
      sessionId: selectedSession?.sessionId ?? "",
      timestamp: selectedSession?.timestamp ?? new Date(0),
    },
    {
      enabled: isSessionTarget && selectedSession !== null,
      staleTime: 60_000,
      // The test panel shows this query's errors inline.
      meta: { silentAllErrors: true },
    },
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
    session: selectedSession,
    sessionsPending: sessionSamples.isPending,
    sourceObject,
    unavailableReason: query.data?.unavailableReason ?? null,
    error: sessionSamples.error?.message ?? query.error?.message ?? null,
  };
}
