/**
 * Hook for lazy-loading observation I/O data.
 *
 * Only fetches when `enabled` is true (row is expanded).
 * Uses staleTime: Infinity to cache results indefinitely within the session.
 */

import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  sendAsPostOption,
  shouldRetryResourceQuery,
} from "@/src/utils/api";
import { useLatched } from "@/src/hooks/useLatched";
import { isTooLargeQueryError } from "@/src/features/traces/fns/isTooLargeQueryError";
import { type FlatLogItem } from "./log-view-types";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";

export interface UseLogViewObservationIOParams {
  observationId: string;
  traceId: string;
  projectId: string;
  startTime: Date;
  /** Only fetch when true (row is expanded) */
  enabled: boolean;
}

/**
 * Fetches observation I/O data (input, output, metadata) lazily.
 *
 * @param params - Parameters including observationId, traceId, projectId, startTime, and enabled flag
 * @returns Query result with observation data, loading state, and inline error/retry state
 */
export function useLogViewObservationIO({
  observationId,
  traceId,
  projectId,
  startTime,
  enabled,
}: UseLogViewObservationIOParams) {
  const { isV4 } = useReadPath();

  // Old path: fetch from observations table (beta OFF)
  const observationsQuery = api.observations.byId.useQuery(
    {
      observationId,
      traceId,
      projectId,
      startTime,
    },
    {
      enabled: enabled && !isV4,
      retry: shouldRetryResourceQuery,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
    },
  );

  // New path: fetch from events table (beta ON)
  const eventsQuery = api.events.batchIO.useQuery(
    {
      projectId,
      traceId,
      observations: [{ id: observationId, traceId }],
      minStartTime: startTime,
      maxStartTime: startTime,
      truncated: false,
    },
    {
      ...sendAsPostOption,
      enabled: enabled && isV4,
      retry: shouldRetryResourceQuery,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      select: (data) => data[0], // Extract single result from batch
      meta: { silentAllErrors: true },
    },
  );

  const activeQuery = isV4 ? eventsQuery : observationsQuery;
  const errorKey = `${isV4 ? "v4" : "v3"}:${traceId}:${observationId}`;
  const rawIsError = activeQuery.isError;
  const errorCode = activeQuery.error?.data?.code;
  const rawIsUnavailable =
    rawIsError && (errorCode === "NOT_FOUND" || errorCode === "UNAUTHORIZED");
  const rawIsTooLarge =
    rawIsError &&
    isTooLargeQueryError(activeQuery.error, { requireSizeMessage: true });
  const isFetching = Boolean(activeQuery.isFetching);
  // Hold error states across an in-place retry or background refetch: TanStack
  // Query v5 resets an errored query with no data back to `pending` (`isError: false`,
  // `error: null`) while refetching.
  const latchedErrorKey = useLatched(rawIsError ? errorKey : null, isFetching);
  const latchedUnavailableKey = useLatched(
    rawIsUnavailable ? errorKey : null,
    isFetching,
  );
  const latchedTooLargeKey = useLatched(
    rawIsTooLarge ? errorKey : null,
    isFetching,
  );
  const isRetrying = isFetching && latchedErrorKey === errorKey;
  const isError = rawIsError || isRetrying;
  const isUnavailable =
    rawIsUnavailable || (isRetrying && latchedUnavailableKey === errorKey);
  const isTooLarge =
    rawIsTooLarge || (isRetrying && latchedTooLargeKey === errorKey);
  const isLoading = activeQuery.isLoading && !isRetrying;

  const { refetch: refetchObservation } = observationsQuery;
  const { refetch: refetchEvents } = eventsQuery;
  const refetch = useCallback(() => {
    if (isV4) {
      refetchEvents();
      return;
    }
    refetchObservation();
  }, [isV4, refetchEvents, refetchObservation]);

  return {
    data: activeQuery.data,
    isLoading,
    error: activeQuery.error,
    isError,
    isUnavailable,
    isTooLarge,
    isRetrying,
    refetch,
  };
}

/**
 * Hook to count how many observations have their I/O data loaded in the cache.
 * Useful for showing progress indicator in virtualized mode.
 */
export function useObservationIOLoadedCount({
  items,
  traceId,
  projectId,
}: {
  items: FlatLogItem[];
  traceId: string;
  projectId: string;
}): { loaded: number; total: number } {
  const queryClient = useQueryClient();

  return useMemo(() => {
    // Filter out TRACE type (which doesn't have observation I/O)
    const observationItems = items.filter((item) => item.node.type !== "TRACE");
    const total = observationItems.length;

    let loaded = 0;
    for (const item of observationItems) {
      // Build the same query key that tRPC uses
      const queryKey = [
        ["observations", "byId"],
        {
          input: {
            observationId: item.node.observationId ?? item.node.id,
            traceId: item.node.traceId ?? traceId,
            projectId,
            startTime: item.node.startTime,
          },
          type: "query",
        },
      ];

      const state = queryClient.getQueryState(queryKey);
      if (state?.status === "success") {
        loaded++;
      }
    }

    return { loaded, total };
  }, [items, traceId, projectId, queryClient]);
}
