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
}: UsePeekDataProps) => {
  const trace = useTraceDetailData({
    projectId,
    traceId,
    timestamp,
    silenceNotFound: true,
  });

  let errorState:
    | {
        kind: "unavailable" | "error";
        isRetrying: boolean;
        onRetry: () => void;
      }
    | undefined;
  if (trace.isNotFound || trace.isUnauthorized) {
    errorState = {
      kind: "unavailable",
      isRetrying: trace.isFetching,
      onRetry: trace.refetch,
    };
  } else if (trace.isError && !trace.data) {
    errorState = {
      kind: "error",
      isRetrying: trace.isFetching,
      onRetry: trace.refetch,
    };
  }

  return {
    ...trace,
    errorState,
  };
};
