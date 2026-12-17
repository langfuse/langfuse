import { TRPCClientError } from "@trpc/client";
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

/**
 * Formats an action failure for inline display, substituting plain copy when
 * the error is a server/transport failure or carries only a raw status title.
 */
export function formatInlineActionError(
  error: unknown,
  fallback: string,
): string {
  if (!(error instanceof Error)) return fallback;
  if (isNetworkConnectivityError(error)) return fallback;
  if (isTrpcZodValidationError(error)) return fallback;

  const trpcCode = getTrpcErrorCode(error);
  if (error instanceof TRPCClientError && !trpcCode) return fallback;
  if (trpcCode === "FORBIDDEN") {
    return "You don't have permission to do that.";
  }
  if (trpcCode && OPAQUE_TRPC_CODES.has(trpcCode)) return fallback;

  const message = error.message.trim();
  if (!message) return fallback;
  if (trpcCode && message === trpcCode) return fallback;
  if (RAW_ERROR_TITLES.has(message.toLowerCase())) return fallback;
  if (message.startsWith("[") && message.endsWith("]")) return fallback;

  return message;
}
