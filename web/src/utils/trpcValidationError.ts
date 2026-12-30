import { TRPCClientError } from "@trpc/client";

import {
  formatValidationIssueLine,
  getValidationIssues,
} from "@/src/features/form-validation/validationIssues";

const getErrorCode = (error: TRPCClientError<any>): string | undefined => {
  const code = (error.data as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : undefined;
};

const getTrpcValidationIssues = (error: unknown) =>
  error instanceof TRPCClientError ? getValidationIssues(error) : null;

/**
 * True when a tRPC client error is Zod input validation (empty / too-short /
 * wrong-type fields), not an application bug.
 *
 * Matches either the Zod 4 JSON issue list on `error.message` or the flattened
 * `data.zodError` attached by the tRPC `errorFormatter`.
 */
export const isTrpcZodValidationError = (error: unknown): boolean =>
  error instanceof TRPCClientError &&
  getErrorCode(error) === "BAD_REQUEST" &&
  getTrpcValidationIssues(error) !== null;

/** Readable Zod validation messages keyed by dot-joined input path, or null when not a Zod error. */
export const getTrpcZodFieldErrors = (
  error: unknown,
): Record<string, string[]> | null => {
  const issues = getTrpcValidationIssues(error);
  if (!issues) return null;

  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const path = issue.path.join(".");
    if (!path) continue;
    fieldErrors[path] = [...(fieldErrors[path] ?? []), issue.message];
  }
  return Object.keys(fieldErrors).length > 0 ? fieldErrors : null;
};

/** One readable `Field: message` line per validation issue, or null when this is not a Zod validation error. */
export const formatTrpcZodValidationDescription = (
  error: unknown,
): string | null => {
  const issues = getTrpcValidationIssues(error);
  return issues ? issues.map(formatValidationIssueLine).join("\n") : null;
};

/** Toast and completion-banner text for one failed score write. */
export const scoreWriteErrorDescription = (error: unknown): string => {
  const formatted = formatTrpcZodValidationDescription(error);
  if (formatted) return formatted;
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return "Could not save this score";
};
