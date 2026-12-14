import { useCallback } from "react";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import { keepPreviousData } from "@tanstack/react-query";
import { useEventsTraceData } from "@/src/features/events/hooks/useEventsTraceData";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useSession } from "next-auth/react";

/**
 * Single source of truth for fetching a trace's detail data, beta-aware (events
 * table when the v4 preview is on, the traces table otherwise). Both the peek
 * and the standalone trace page use this so the fetch isn't forked — it exposes
 * the union of what each surface needs (the page's not-found / unauthorized
 * pages and the truncation flag; the peek just reads `data`/`isLoading`).
 */
export function useTraceDetailData({
  projectId,
  traceId,
  timestamp,
  enabled = true,
}: {
  projectId: string;
  traceId?: string;
  timestamp?: Date;
  enabled?: boolean;
}) {
  const { isV4 } = useReadPath();
  const { status: sessionStatus } = useSession();
  const isUnauthenticated = sessionStatus === "unauthenticated";
  const traceReadConfig = api.public.traceReadConfig.useQuery(undefined, {
    enabled: isUnauthenticated,
    staleTime: Infinity,
  });
  const isTraceSourceLoading =
    sessionStatus === "loading" ||
    (isUnauthenticated && traceReadConfig.isLoading);
  const unauthenticatedEventsReadEnabled =
    traceReadConfig.data?.v4WriteMode === "dual" ||
    traceReadConfig.data?.v4WriteMode === "events_only";
  const useEventsTraceSource =
    isV4 || (isUnauthenticated && unauthenticatedEventsReadEnabled);

  // Old path: traces table (beta OFF).
  const tracesQuery = api.traces.byIdWithObservationsAndScores.useQuery(
    {
      traceId: traceId ?? "",
      projectId,
      timestamp,
    },
    {
      enabled:
        enabled &&
        !!traceId &&
        !!projectId &&
        !isTraceSourceLoading &&
        !useEventsTraceSource,
      retry: shouldRetryResourceQuery,
      staleTime: 60 * 1000,
      placeholderData: keepPreviousData,
      meta: { silentHttpCodes: [404] },
    },
  );

  // New path: events table (beta ON).
  const eventsData = useEventsTraceData({
    projectId,
    traceId: traceId ?? "",
    timestamp,
    enabled:
      enabled &&
      !!traceId &&
      !!projectId &&
      !isTraceSourceLoading &&
      useEventsTraceSource,
  });

  const { refetch: refetchTraces } = tracesQuery;
  const refetchLegacyTrace = useCallback(() => {
    refetchTraces();
  }, [refetchTraces]);

  if (isTraceSourceLoading) {
    return {
      data: undefined,
      isLoading: true,
      isRefetching: false,
      error: null,
      isError: false,
      isNotFound: false,
      isUnauthorized: false,
      truncatedAtObservations: undefined,
      isPlaceholderData: false,
      refetch: () => {},
    };
  }

  if (useEventsTraceSource) {
    // useEventsTraceData types its error as `unknown`; narrow to the trpc shape
    // to read the code (the non-beta branch gets this for free from the typed
    // tracesQuery.error).
    const eventsErrorCode = (
      eventsData.error as { data?: { code?: string } } | null | undefined
    )?.data?.code;
    const isUnauthorized = eventsErrorCode === "UNAUTHORIZED";
    return {
      data: eventsData.data,
      isLoading: eventsData.isLoading,
      isRefetching: eventsData.isRefetching,
      error: eventsData.error,
      isError: !!eventsData.error,
      // The events path can surface a missing trace either as NOT_FOUND from
      // trace access middleware or as no observations after loading with no
      // error. Other errors (UNAUTHORIZED, 5xx, network failures) must not be
      // mislabeled as a missing trace.
      isNotFound:
        !eventsData.isLoading &&
        !eventsData.data &&
        (eventsErrorCode === "NOT_FOUND" || !eventsData.error),
      isUnauthorized,
      truncatedAtObservations: eventsData.truncatedAtObservations,
      isPlaceholderData: eventsData.isPlaceholderData,
      refetch: eventsData.refetch,
    };
  }

  return {
    data: tracesQuery.data,
    isLoading: tracesQuery.isLoading,
    isRefetching: tracesQuery.isRefetching,
    error: tracesQuery.error,
    isError: tracesQuery.isError,
    isNotFound: tracesQuery.error?.data?.code === "NOT_FOUND",
    isUnauthorized: tracesQuery.error?.data?.code === "UNAUTHORIZED",
    // The traces-table read path has no row cap.
    truncatedAtObservations: undefined,
    isPlaceholderData: tracesQuery.isPlaceholderData,
    refetch: refetchLegacyTrace,
  };
}
