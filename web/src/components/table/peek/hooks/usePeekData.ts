import { useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";

type UsePeekDataProps = {
  projectId: string;
  traceId?: string;
  timestamp?: Date;
};

/**
 * Peek's trace-data hook — a thin wrapper over the shared
 * {@link useTraceDetailData} so the peek and the standalone trace page fetch
 * through one place. Silences 401/404 toasts so peek drawers render unavailable
 * traces inline.
 */
export const usePeekData = ({
  projectId,
  traceId,
  timestamp,
}: UsePeekDataProps) =>
  useTraceDetailData({
    projectId,
    traceId,
    timestamp,
    silenceNotFound: true,
  });
