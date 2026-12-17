import { getTrpcErrorCode } from "@/src/utils/api";
import {
  isTrpcNonJsonBodyError,
  TrpcNonJsonResponseError,
} from "@/src/utils/trpcResponseParseError";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";

/**
 * Returns a user-facing error message for an inline action failure, falling
 * back when the error has no message, carries only a bare tRPC error code, or
 * came from a non-JSON transport failure.
 */
export function formatActionError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  if (
    isTrpcNonJsonBodyError(error) ||
    error instanceof TrpcNonJsonResponseError
  ) {
    return fallback;
  }
  const validationDescription = formatTrpcZodValidationDescription(error);
  if (validationDescription) return validationDescription;
  const message = error.message.trim();
  if (!message) return fallback;
  const trpcCode = getTrpcErrorCode(error);
  if (trpcCode && message === trpcCode) return fallback;
  return message;
}
