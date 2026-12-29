import { isTooLargeQueryError } from "@/src/features/traces/fns/isTooLargeQueryError";
import { useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";

type UsePeekDataProps = {
  projectId: string;
  traceId?: string;
  timestamp?: Date;
};

/**
 * Peek's trace-data hook — a thin wrapper over the shared
 * {@link useTraceDetailData} so the peek and the standalone trace page fetch
 * through one place. Silences primary trace error toasts so peek drawers render
 * unavailable, oversized, and failed traces inline without duplicate toasts.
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
    silenceAllErrors: true,
  });

  const isTooLarge = trace.isError && isTooLargeQueryError(trace.error);

  let errorState:
    | {
        kind: "unavailable" | "error";
        isRetrying: boolean;
        onRetry: () => void;
      }
    | {
        kind: "too-large";
      }
    | undefined;
  if (trace.isNotFound || trace.isUnauthorized) {
    errorState = {
      kind: "unavailable",
      isRetrying: trace.isFetching,
      onRetry: trace.refetch,
    };
  } else if (isTooLarge && !trace.data) {
    errorState = { kind: "too-large" };
  } else if (trace.isError && !trace.data) {
    errorState = {
      kind: "error",
      isRetrying: trace.isFetching,
      onRetry: trace.refetch,
    };
  }

  return {
    ...trace,
    isTooLarge,
    errorState,
  };
};
