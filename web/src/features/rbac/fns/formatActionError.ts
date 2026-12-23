import { isSerializedData } from "@/src/features/form-validation/validationIssues";
import { getTrpcErrorCode } from "@/src/utils/api";
import {
  isTrpcNonJsonBodyError,
  TrpcNonJsonResponseError,
} from "@/src/utils/trpcResponseParseError";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";

const GENERIC_FORBIDDEN_MESSAGES = new Set([
  "Forbidden, user does not have access to this resource or action",
  "User does not have access to this resource or action",
  "You do not have access to delete organization members",
]);

/**
 * Returns a user-facing error message for an inline action failure, falling
 * back when the error has no message, carries only a bare tRPC error code or
 * serialized data, or came from a non-JSON transport failure.
 */
export function formatActionError(
  error: unknown,
  fallback: string,
  options?: { forbiddenMessage?: string },
): string {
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
  if (!message || isSerializedData(message)) return fallback;
  const trpcCode = getTrpcErrorCode(error);
  if (
    options?.forbiddenMessage &&
    trpcCode === "FORBIDDEN" &&
    GENERIC_FORBIDDEN_MESSAGES.has(message)
  ) {
    return options.forbiddenMessage;
  }
  if (trpcCode && message === trpcCode) return fallback;
  return message;
}
