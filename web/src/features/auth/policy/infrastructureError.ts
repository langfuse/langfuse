import {
  type InternalServerError,
  type ServiceUnavailableError,
} from "@langfuse/shared";
import { logger, redactLangfuseSecretKeys } from "@langfuse/shared/src/server";

import { isPrismaException } from "@/src/utils/exceptions";
import {
  internalServerError,
  serviceUnavailableError,
  type ErrorResult,
} from "./types";

/** infrastructureError logs a failed dependency call with secret keys redacted and returns a generic 503 for transient Prisma failures, otherwise a generic 500, so diagnostics never reach the response. */
export function infrastructureError(
  diagnostic: string,
  error?: unknown,
): ErrorResult<ServiceUnavailableError | InternalServerError> {
  logger.error(redactLangfuseSecretKeys(diagnostic), {
    error: redactLangfuseSecretKeys(errorDiagnostic(error)),
  });
  return isPrismaException(error)
    ? serviceUnavailableError()
    : internalServerError();
}

/** errorDiagnostic renders a caught value with its stack when it has one. */
function errorDiagnostic(error: unknown): string {
  if (error === undefined) return "";
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
}
