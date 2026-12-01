import { type TranscriptSource } from "@/src/features/traces/components/InternalTranscriptDialogController";
import { api } from "@/src/utils/api";

/** The trace rendered as Topics summarizer input. */
export function useTopicsTranscript(source: TranscriptSource) {
  return api.events.topicsTranscriptByTraceId.useQuery(source, {
    staleTime: 60 * 1000,
  });
}
