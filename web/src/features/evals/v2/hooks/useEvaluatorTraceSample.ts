import { useMemo } from "react";
import {
  EvalTargetObject,
  TRACE_TRANSCRIPT_EVAL_COLUMN,
  toEvalVariables,
} from "@langfuse/shared";

import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { api } from "@/src/utils/api";

export type TraceTranscriptUnavailableReason =
  | "no_messages"
  | "too_large"
  | "too_many_observations";

/** The transcript of one sample's trace, keyed like the eval reads it. */
export function useTraceSampleTranscript({
  projectId,
  sample,
  enabled,
}: {
  projectId: string;
  sample: SampleObservation | null;
  enabled: boolean;
}) {
  const query = api.events.transcriptByTraceId.useQuery(
    {
      projectId,
      traceId: sample?.traceId ?? "",
      timestamp: sample?.startTime,
      context: "other",
      checkSizeLimit: true,
    },
    { enabled: enabled && Boolean(sample?.traceId) },
  );
  const hasMessages = (query.data?.transcript?.threads ?? []).some(
    (thread) =>
      (thread.conversationHistory?.length ?? 0) > 0 ||
      thread.currentTurn.messages.length > 0,
  );
  let unavailableReason: TraceTranscriptUnavailableReason | null = null;
  if (query.isSuccess) {
    if (query.data.tooLarge) unavailableReason = "too_large";
    else if (query.data.cutoff) unavailableReason = "too_many_observations";
    else if (!hasMessages) unavailableReason = "no_messages";
  }
  const sourceObject = useMemo(
    () =>
      query.data?.transcript && !unavailableReason
        ? {
            [TRACE_TRANSCRIPT_EVAL_COLUMN]: toEvalVariables(
              query.data.transcript.threads,
            ),
          }
        : null,
    [query.data, unavailableReason],
  );

  return {
    sourceObject,
    isPending: query.isPending && query.fetchStatus !== "idle",
    unavailableReason,
    error: query.error?.message ?? null,
  };
}

/** The transcript of the selected sample while the setup targets traces. */
export function useEvaluatorTraceSample(projectId: string) {
  const selectedObservation = useEvaluatorSetupStore(
    (state) => state.selectedObservation,
  );
  const isTraceTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
  );
  return useTraceSampleTranscript({
    projectId,
    sample: selectedObservation,
    enabled: isTraceTarget,
  });
}
