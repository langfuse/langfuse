import { TRPCClientError } from "@trpc/client";
import {
  formatValidationIssueLine,
  getValidationIssues,
  isSerializedData,
} from "@/src/features/form-validation/validationIssues";
import { getTrpcErrorCode, isNetworkConnectivityError } from "@/src/utils/api";
import { isTrpcZodValidationError } from "@/src/utils/trpcValidationError";

const RAW_ERROR_TITLES = new Set([
  "bad request",
  "conflict",
  "failed to fetch",
  "forbidden",
  "internal server error",
  "not found",
  "precondition failed",
  "too many requests",
  "unable to transform response from server",
  "unauthorized",
  "unprocessable content",
]);

const OPAQUE_TRPC_CODES = new Set([
  "INTERNAL_SERVER_ERROR",
  "TOO_MANY_REQUESTS",
  "UNAUTHORIZED",
]);

const FORBIDDEN_FALLBACK = "You don't have permission to do that.";

const OPAQUE_FORBIDDEN_RE =
  /^(?:forbidden\b|unauthorized\b|user does not have access\b|access denied\b)/i;

/** Validation issues from a tRPC input validation error or a `ZodError`. */
function getInlineValidationIssues(error: Error) {
  if (error instanceof TRPCClientError && !isTrpcZodValidationError(error)) {
    return null;
  }
  return getValidationIssues(error);
}

/**
 * Formats an action failure for inline display, surfacing input validation
 * reasons and domain messages while substituting plain copy when the error is
 * a server/transport failure or carries only a raw status title.
 */
export function formatInlineActionError(
  error: unknown,
  fallback: string,
): string {
  if (!(error instanceof Error)) return fallback;
  if (isNetworkConnectivityError(error)) return fallback;

  const validationIssues = getInlineValidationIssues(error);
  if (validationIssues) {
    return validationIssues.map(formatValidationIssueLine).join("; ");
  }

  const trpcCode = getTrpcErrorCode(error);
  if (error instanceof TRPCClientError && !trpcCode) return fallback;
  if (trpcCode === "FORBIDDEN") {
    const message = error.message.trim();
    if (
      !message ||
      message === trpcCode ||
      RAW_ERROR_TITLES.has(message.toLowerCase()) ||
      OPAQUE_FORBIDDEN_RE.test(message) ||
      isSerializedData(message)
    ) {
      return FORBIDDEN_FALLBACK;
    }
    return message;
  }
  if (trpcCode && OPAQUE_TRPC_CODES.has(trpcCode)) return fallback;

  const message = error.message.trim();
  if (!message) return fallback;
  if (trpcCode && message === trpcCode) return fallback;
  if (RAW_ERROR_TITLES.has(message.toLowerCase())) return fallback;
  if (isSerializedData(message)) return fallback;

  return message;
}
