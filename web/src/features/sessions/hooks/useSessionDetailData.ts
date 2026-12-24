import { useLatched } from "@/src/hooks/useLatched";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";

/**
 * Detail pages render 401 and 404 inline, so those responses must not toast.
 * Every observer of this query key has to pass the same meta: TanStack Query
 * keeps one options object, and the last observer to mount overwrites it.
 */
export const SESSION_DETAIL_QUERY_META = { silentHttpCodes: [401, 404] };

function useLatchedSessionNotFound({
  projectId,
  sessionId,
  rawIsNotFound,
  isFetching,
}: {
  projectId: string;
  sessionId: string;
  rawIsNotFound: boolean;
  isFetching: boolean;
}) {
  const sessionKey = `${projectId}:${sessionId}`;
  // Hold the not-found state across an in-place retry of the same session id:
  // refetching an errored query with no data resets TanStack Query v5 back to
  // `pending` with `error: null` until the retry settles.
  const notFoundSessionKey = useLatched(
    rawIsNotFound ? sessionKey : null,
    isFetching,
  );
  return rawIsNotFound || (isFetching && notFoundSessionKey === sessionKey);
}

export function useLegacySessionDetailData({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId: string;
}) {
  const enabled = Boolean(projectId) && Boolean(sessionId);
  const query = api.sessions.byIdWithScores.useQuery(
    {
      sessionId,
      projectId,
    },
    {
      enabled,
      retry: shouldRetryResourceQuery,
      meta: SESSION_DETAIL_QUERY_META,
    },
  );
  const isFetching = Boolean(query.isFetching);
  const isNotFound = useLatchedSessionNotFound({
    projectId,
    sessionId,
    rawIsNotFound: enabled && query.error?.data?.code === "NOT_FOUND",
    isFetching,
  });

  return {
    ...query,
    isUnauthorized: query.error?.data?.code === "UNAUTHORIZED",
    isNotFound,
  };
}

export function useEventsSessionDetailData({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId: string;
}) {
  const enabled = Boolean(projectId) && Boolean(sessionId);
  const query = api.sessions.byIdWithScoresFromEvents.useQuery(
    {
      sessionId,
      projectId,
    },
    {
      enabled,
      retry: shouldRetryResourceQuery,
      meta: SESSION_DETAIL_QUERY_META,
    },
  );
  const isFetching = Boolean(query.isFetching);
  const isNotFound = useLatchedSessionNotFound({
    projectId,
    sessionId,
    rawIsNotFound: enabled && query.error?.data?.code === "NOT_FOUND",
    isFetching,
  });

  return {
    ...query,
    isUnauthorized: query.error?.data?.code === "UNAUTHORIZED",
    isNotFound,
  };
}
