import { getTrpcErrorCode } from "@/src/utils/api";

/**
 * Returns a user-facing error message for an inline action failure, falling
 * back when the error has no message or carries only a bare tRPC error code.
 */
export function formatActionError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const message = error.message.trim();
  if (!message) return fallback;
  const trpcCode = getTrpcErrorCode(error);
  if (trpcCode && message === trpcCode) return fallback;
  return message;
}
