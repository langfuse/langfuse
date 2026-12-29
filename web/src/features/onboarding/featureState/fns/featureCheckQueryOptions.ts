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
  dataUpdatedAt: number;
  errorUpdateCount: number;
};

type FeatureCheckQuery = {
  state: FeatureCheckQueryState;
};

type ErrorBaseline = {
  errorCountAtLastSuccess: number;
  lastDataUpdatedAt: number;
};

const errorBaselines = new WeakMap<object, ErrorBaseline>();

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

const getRefetchInterval = (query: FeatureCheckQuery): number | false => {
  const { state } = query;

  if (state.status === "success") {
    errorBaselines.set(query, {
      errorCountAtLastSuccess: state.errorUpdateCount,
      lastDataUpdatedAt: state.dataUpdatedAt,
    });
  }

  if (state.fetchStatus === "fetching") {
    return false;
  }

  if (state.status === "error") {
    if (isNonPollableError(state.error)) {
      return false;
    }

    const previous = errorBaselines.get(query);
    let errorCountAtLastSuccess = previous?.errorCountAtLastSuccess ?? 0;

    if (
      state.dataUpdatedAt > 0 &&
      state.dataUpdatedAt > (previous?.lastDataUpdatedAt ?? 0)
    ) {
      errorCountAtLastSuccess = Math.max(state.errorUpdateCount - 1, 0);
      errorBaselines.set(query, {
        errorCountAtLastSuccess,
        lastDataUpdatedAt: state.dataUpdatedAt,
      });
    }

    const consecutiveErrors = Math.max(
      state.errorUpdateCount - errorCountAtLastSuccess,
      1,
    );
    const exponent = Math.min(consecutiveErrors, 10);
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
          refetchInterval: (query: FeatureCheckQuery) =>
            getRefetchInterval(query),
        }
      : {}),
  };
}
