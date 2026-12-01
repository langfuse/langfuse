import { useMemo } from "react";
import {
  TopicsTargetObject,
  TRACE_TRANSCRIPT_EVAL_COLUMN,
  toEvalVariables,
} from "@langfuse/shared";

import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { api } from "@/src/utils/api";

export type TraceTranscriptUnavailableReason = "no_messages" | "too_large";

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
  const tooLarge = query.isSuccess && query.data.tooLarge === true;
  const sourceObject = useMemo(
    () =>
      query.data?.transcript && !tooLarge
        ? {
            [TRACE_TRANSCRIPT_EVAL_COLUMN]: toEvalVariables(
              query.data.transcript.threads,
            ),
          }
        : null,
    [query.data, tooLarge],
  );
  const hasMessages = (query.data?.transcript?.threads ?? []).some(
    (thread) =>
      (thread.conversationHistory?.length ?? 0) > 0 ||
      thread.currentTurn.messages.length > 0,
  );
  const hasNoMessages = query.isSuccess && !tooLarge && !hasMessages;
  let unavailableReason: TraceTranscriptUnavailableReason | null = null;
  if (tooLarge) unavailableReason = "too_large";
  else if (hasNoMessages) unavailableReason = "no_messages";

  return {
    sourceObject,
    cutoff: query.data?.cutoff ?? false,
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
    (state) => state.targetObject === TopicsTargetObject,
  );
  return useTraceSampleTranscript({
    projectId,
    sample: selectedObservation,
    enabled: isTraceTarget,
  });
}
