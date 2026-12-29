import { useCallback } from "react";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import { keepPreviousData } from "@tanstack/react-query";
import { useEventsTraceData } from "@/src/features/events/hooks/useEventsTraceData";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useLatched } from "@/src/hooks/useLatched";
import { isTooLargeQueryError } from "@/src/features/traces/fns/isTooLargeQueryError";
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
  silenceNotFound = false,
  silenceAllErrors = false,
}: {
  projectId: string;
  traceId?: string;
  timestamp?: Date;
  enabled?: boolean;
  /** Silence global 401 and 404 toasts when the caller renders them inline. */
  silenceNotFound?: boolean;
  /** Silence all global error toasts on the primary trace query when rendered inline. */
  silenceAllErrors?: boolean;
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

  let legacyQueryMeta:
    | { silentAllErrors: true }
    | { silentHttpCodes: number[] }
    | undefined;
  if (silenceAllErrors) {
    legacyQueryMeta = { silentAllErrors: true };
  } else if (silenceNotFound) {
    legacyQueryMeta = { silentHttpCodes: [401, 404] };
  }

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
      meta: legacyQueryMeta,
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
    silenceNotFound,
    silenceAllErrors,
  });

  const { refetch: refetchTraces } = tracesQuery;
  const refetchLegacyTrace = useCallback(() => {
    refetchTraces();
  }, [refetchTraces]);

  const eventsErrorCode = (
    eventsData.error as { data?: { code?: string } } | null | undefined
  )?.data?.code;
  const eventsIsNotFound =
    !eventsData.isLoading &&
    !eventsData.isPlaceholderData &&
    !eventsData.data &&
    (eventsErrorCode === "NOT_FOUND" || !eventsData.error);
  let rawIsNotFound = false;
  let rawIsUnauthorized = false;
  let rawIsError = false;
  let rawIsTooLarge = false;
  let isFetching = false;
  if (!isTraceSourceLoading && enabled && !!traceId && !!projectId) {
    rawIsNotFound = useEventsTraceSource
      ? eventsIsNotFound
      : !tracesQuery.isPlaceholderData &&
        tracesQuery.error?.data?.code === "NOT_FOUND";
    rawIsUnauthorized = useEventsTraceSource
      ? !eventsData.isPlaceholderData && eventsErrorCode === "UNAUTHORIZED"
      : !tracesQuery.isPlaceholderData &&
        tracesQuery.error?.data?.code === "UNAUTHORIZED";
    rawIsError = useEventsTraceSource
      ? !eventsData.isPlaceholderData && !!eventsData.error
      : !tracesQuery.isPlaceholderData && tracesQuery.isError;
    rawIsTooLarge = useEventsTraceSource
      ? !eventsData.isPlaceholderData &&
        !!eventsData.error &&
        isTooLargeQueryError(eventsData.error, { requireSizeMessage: true })
      : !tracesQuery.isPlaceholderData &&
        tracesQuery.isError &&
        isTooLargeQueryError(tracesQuery.error, { requireSizeMessage: true });
    isFetching = useEventsTraceSource
      ? Boolean(eventsData.isFetching)
      : Boolean(tracesQuery.isFetching);
  }
  // Hold error, too-large, and unavailable states across an in-place retry or
  // background refetch of the same trace id: refetching an errored query with
  // no data resets TanStack Query v5 back to `pending` with `error: null`.
  const notFoundTraceId = useLatched(
    rawIsNotFound ? (traceId ?? null) : null,
    isFetching,
  );
  const isNotFound =
    rawIsNotFound || (isFetching && notFoundTraceId === traceId);
  const unauthorizedTraceId = useLatched(
    rawIsUnauthorized ? (traceId ?? null) : null,
    isFetching,
  );
  const isUnauthorized =
    rawIsUnauthorized || (isFetching && unauthorizedTraceId === traceId);
  const errorTraceId = useLatched(
    rawIsError ? (traceId ?? null) : null,
    isFetching,
  );
  const isError = rawIsError || (isFetching && errorTraceId === traceId);
  const tooLargeTraceId = useLatched(
    rawIsTooLarge ? (traceId ?? null) : null,
    isFetching,
  );
  const isTooLarge =
    rawIsTooLarge || (isFetching && tooLargeTraceId === traceId);

  if (isTraceSourceLoading) {
    return {
      data: undefined,
      isLoading: true,
      isFetching: false,
      error: null,
      isError: false,
      isTooLarge: false,
      isNotFound: false,
      isUnauthorized: false,
      truncatedAtObservations: undefined,
      isPlaceholderData: false,
      rootIOStatus: undefined,
      refetch: () => {},
    };
  }

  const hasTerminalError = isNotFound || isUnauthorized || isError;

  if (useEventsTraceSource) {
    const dropStalePlaceholder =
      hasTerminalError && eventsData.isPlaceholderData;
    return {
      data: dropStalePlaceholder ? undefined : eventsData.data,
      isLoading: eventsData.isLoading,
      isFetching,
      error: eventsData.error,
      isError,
      isTooLarge,
      isNotFound,
      isUnauthorized,
      truncatedAtObservations: eventsData.truncatedAtObservations,
      isPlaceholderData: dropStalePlaceholder
        ? false
        : eventsData.isPlaceholderData,
      rootIOStatus: eventsData.rootIOStatus,
      refetch: eventsData.refetch,
    };
  }

  const dropStalePlaceholder =
    hasTerminalError && tracesQuery.isPlaceholderData;
  return {
    data: dropStalePlaceholder ? undefined : tracesQuery.data,
    isLoading: tracesQuery.isLoading,
    isFetching,
    error: tracesQuery.error,
    isError,
    isTooLarge,
    isNotFound,
    isUnauthorized,
    // The traces-table read path has no row cap.
    truncatedAtObservations: undefined,
    isPlaceholderData: dropStalePlaceholder
      ? false
      : tracesQuery.isPlaceholderData,
    rootIOStatus: undefined,
    refetch: refetchLegacyTrace,
  };
}
