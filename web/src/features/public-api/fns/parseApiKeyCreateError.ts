import {
  FUTURE_EXPIRATION_ERROR,
  type ApiKeyCreateErrors,
} from "@/src/features/public-api/constants/apiKeyCreateErrors";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { getTrpcErrorCode } from "@/src/utils/api";
import { getTrpcZodFieldErrors } from "@/src/utils/trpcValidationError";

const DEFAULT_CREATE_ERROR = "Couldn't create API key. Try again.";

const GENERIC_FORBIDDEN_MESSAGES = new Set([
  "Forbidden, user does not have access to this resource or action",
  "User does not have access to this resource or action",
]);

function ensureSentence(message: string): string {
  const trimmed = message.trim();
  if (!trimmed) return trimmed;
  return /[.?!]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** Splits an API key creation failure into plain-language field and form errors. */
export function parseApiKeyCreateError(error: unknown): ApiKeyCreateErrors {
  const fieldErrors = getTrpcZodFieldErrors(error);
  if (fieldErrors) {
    const rawExpiration = fieldErrors.expiresAt?.[0];
    const rawName = fieldErrors.name?.[0];

    let expirationError: string | null = null;
    if (rawExpiration) {
      expirationError = rawExpiration.toLowerCase().includes("future")
        ? FUTURE_EXPIRATION_ERROR
        : ensureSentence(rawExpiration);
    }

    const nameError = rawName ? ensureSentence(rawName) : null;

    const otherMessages = Object.entries(fieldErrors)
      .filter(([field]) => field !== "expiresAt" && field !== "name")
      .flatMap(([, messages]) => messages.map(ensureSentence));

    let formError: string | null = null;
    if (otherMessages.length > 0) {
      formError = otherMessages.join(" ");
    } else if (!expirationError && !nameError) {
      formError = DEFAULT_CREATE_ERROR;
    }

    return { expirationError, nameError, formError };
  }

  if (
    getTrpcErrorCode(error) === "FORBIDDEN" &&
    error instanceof Error &&
    GENERIC_FORBIDDEN_MESSAGES.has(error.message.trim())
  ) {
    return {
      expirationError: null,
      nameError: null,
      formError: "You don't have permission to create API keys.",
    };
  }

  return {
    expirationError: null,
    nameError: null,
    formError: formatActionError(error, DEFAULT_CREATE_ERROR),
  };
}
