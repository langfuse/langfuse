import { TRPCClientError } from "@trpc/client";
import { RESOURCE_LIMIT_ERROR_MESSAGE } from "@langfuse/shared";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";

type TrpcErrorMeta = {
  code?: unknown;
  httpStatus?: unknown;
};

const getErrorMeta = (error: unknown): TrpcErrorMeta | undefined => {
  if (error instanceof TRPCClientError) {
    return error.data as TrpcErrorMeta | undefined;
  }
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = (error as { data?: unknown }).data;
    if (typeof data === "object" && data !== null) {
      return data as TrpcErrorMeta;
    }
  }
  return undefined;
};

export const isTrpcNotFoundError = (error: unknown): boolean => {
  const meta = getErrorMeta(error);
  return meta?.code === "NOT_FOUND" || meta?.httpStatus === 404;
};

export const isTrpcAccessError = (error: unknown): boolean => {
  const meta = getErrorMeta(error);
  return (
    meta?.code === "FORBIDDEN" ||
    meta?.code === "UNAUTHORIZED" ||
    meta?.httpStatus === 401 ||
    meta?.httpStatus === 403
  );
};

const GENERIC_CLIENT_MESSAGES = new Set([
  "bad request",
  "conflict",
  "forbidden",
  "unauthorized",
  "not found",
  "internal server error",
]);

const extractSpecificClientMessage = (error: unknown): string | null => {
  if (!(error instanceof Error)) return null;
  const trimmed = error.message.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return null;
  if (GENERIC_CLIENT_MESSAGES.has(trimmed.toLowerCase())) return null;
  return trimmed;
};

/**
 * Formats a dashboard mutation error for inline UI copy without exposing raw
 * tRPC error titles, stack traces, or server internals.
 */
export const formatDashboardActionError = (
  error: unknown,
  fallback: string,
): string => {
  const meta = getErrorMeta(error);
  const code = typeof meta?.code === "string" ? meta.code : undefined;
  const httpStatus =
    typeof meta?.httpStatus === "number" ? meta.httpStatus : undefined;

  if (code === "UNAUTHORIZED" || httpStatus === 401) {
    return "Sign in again to continue.";
  }

  if (code === "FORBIDDEN" || httpStatus === 403) {
    return "You don't have permission to perform this action.";
  }

  if (code === "NOT_FOUND" || httpStatus === 404) {
    return "This dashboard no longer exists.";
  }

  if (code === "TOO_MANY_REQUESTS" || httpStatus === 429) {
    return "Too many requests. Please try again in a moment.";
  }

  if (code === "BAD_REQUEST" || httpStatus === 400) {
    const zodMessage = formatTrpcZodValidationDescription(error);
    if (zodMessage) return zodMessage;
    return extractSpecificClientMessage(error) ?? fallback;
  }

  if (code === "CONFLICT" || httpStatus === 409) {
    return extractSpecificClientMessage(error) ?? fallback;
  }

  return fallback;
};

const isActionableQueryErrorString = (message: string): boolean => {
  return (
    message.includes(RESOURCE_LIMIT_ERROR_MESSAGE) ||
    message.includes("The query result is too large.") ||
    message.includes("Please narrow your request") ||
    message.includes("Clear the Agent filter")
  );
};

/**
 * Formats a dashboard query error for inline card states: preserves actionable
 * server guidance (such as ClickHouse 422 resource limits or agent-filter
 * mismatches) while keeping generic retry copy for 5xx/unknown failures.
 */
export const formatDashboardQueryError = (
  error: unknown,
  fallback = "Please try again.",
): string => {
  if (typeof error === "string") {
    const trimmed = error.trim();
    if (trimmed && isActionableQueryErrorString(trimmed)) {
      return trimmed;
    }
    return fallback;
  }

  const meta = getErrorMeta(error);
  const code = typeof meta?.code === "string" ? meta.code : undefined;
  const httpStatus =
    typeof meta?.httpStatus === "number" ? meta.httpStatus : undefined;

  if (code === "UNPROCESSABLE_CONTENT" || httpStatus === 422) {
    return extractSpecificClientMessage(error) ?? RESOURCE_LIMIT_ERROR_MESSAGE;
  }

  if (code === "TOO_MANY_REQUESTS" || httpStatus === 429) {
    return "Too many requests. Please try again in a moment.";
  }

  if (code === "UNAUTHORIZED" || httpStatus === 401) {
    return "Sign in again to continue.";
  }

  if (code === "FORBIDDEN" || httpStatus === 403) {
    return "You don't have permission to view this data.";
  }

  if (code === "BAD_REQUEST" || httpStatus === 400) {
    const zodMessage = formatTrpcZodValidationDescription(error);
    if (zodMessage) return zodMessage;
    return extractSpecificClientMessage(error) ?? fallback;
  }

  if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (trimmed && isActionableQueryErrorString(trimmed)) {
      return trimmed;
    }
  }

  return fallback;
};
