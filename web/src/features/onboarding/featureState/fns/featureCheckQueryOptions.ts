import { TRPCClientError } from "@trpc/client";

import { shouldRetryQuery } from "@/src/utils/api";
import { readAnnotatedResponseStatus } from "@/src/utils/trpcResponseParseError";

const BASE_POLL_INTERVAL_MS = 10_000;
const MAX_ERROR_BACKOFF_MS = 300_000;
const NON_POLLABLE_HTTP_STATUSES = new Set([401, 403]);

type FeatureCheckQueryState = {
  status: "pending" | "error" | "success";
  fetchStatus: "fetching" | "paused" | "idle";
  error: unknown;
  errorUpdateCount: number;
};

const getErrorHttpStatus = (error: unknown): number | undefined => {
  if (!(error instanceof TRPCClientError)) return undefined;

  if (typeof error.data?.httpStatus === "number") {
    return error.data.httpStatus;
  }

  if (error.data?.code === "FORBIDDEN") return 403;
  if (error.data?.code === "UNAUTHORIZED") return 401;

  const annotated = readAnnotatedResponseStatus(error.cause);
  if (annotated !== undefined) return annotated;

  const response = (error.meta as { response?: unknown } | undefined)?.response;
  return response instanceof Response ? response.status : undefined;
};

const isNonPollableError = (error: unknown): boolean => {
  const status = getErrorHttpStatus(error);
  return status !== undefined && NON_POLLABLE_HTTP_STATUSES.has(status);
};

const shouldRetryFeatureCheck = (
  failureCount: number,
  error: unknown,
): boolean =>
  !isNonPollableError(error) && shouldRetryQuery(failureCount, error);

const getRefetchInterval = (state: FeatureCheckQueryState): number | false => {
  if (state.fetchStatus === "fetching") {
    return false;
  }

  if (state.status === "error") {
    if (isNonPollableError(state.error)) {
      return false;
    }

    const exponent = Math.min(Math.max(state.errorUpdateCount, 1), 10);
    return Math.min(
      BASE_POLL_INTERVAL_MS * 2 ** exponent,
      MAX_ERROR_BACKOFF_MS,
    );
  }

  return BASE_POLL_INTERVAL_MS;
};

/** Shared query options for background onboarding data checks: quiet errors, fail-fast on 401/403, and optional 10 s polling that stops on 401/403 and backs off after other failures. */
export function featureCheckQueryOptions({
  isEnabled,
  shouldPoll,
}: {
  isEnabled: boolean;
  shouldPoll: boolean;
}) {
  return {
    enabled: isEnabled,
    meta: { silentAllErrors: true },
    retry: shouldRetryFeatureCheck,
    trpc: { context: { skipBatch: true } },
    ...(shouldPoll
      ? {
          refetchInterval: (query: { state: FeatureCheckQueryState }) =>
            getRefetchInterval(query.state),
        }
      : {}),
  };
}
