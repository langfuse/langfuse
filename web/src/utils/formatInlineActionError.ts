import { TRPCClientError } from "@trpc/client";
import { ZodError } from "zod";
import { getTrpcErrorCode, isNetworkConnectivityError } from "@/src/utils/api";
import {
  formatTrpcZodValidationDescription,
  isTrpcZodValidationError,
} from "@/src/utils/trpcValidationError";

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

const VALIDATION_PATH_RE = /^[A-Za-z0-9_.$[\]-]+$/;

function formatValidationField(path: string): string {
  const words = path
    .split(".")
    .filter((segment) => segment.length > 0 && !/^\d+$/.test(segment))
    .map((segment) =>
      segment
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean)
    .join(" ");

  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatValidationLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return "";

  const colonIndex = trimmed.indexOf(": ");
  if (colonIndex > 0) {
    const prefix = trimmed.slice(0, colonIndex);
    const rest = trimmed.slice(colonIndex + 2).trim();
    if (VALIDATION_PATH_RE.test(prefix) && rest) {
      const label = formatValidationField(prefix);
      return label ? `${label}: ${rest}` : rest;
    }
  }

  return trimmed;
}

function formatValidationDescription(description: string): string {
  return description
    .split("\n")
    .map(formatValidationLine)
    .filter(Boolean)
    .join("; ");
}

function getZodIssues(
  error: unknown,
): ReadonlyArray<{ path?: unknown; message?: unknown }> | null {
  if (error instanceof ZodError) return error.issues;
  if (
    error instanceof Error &&
    error.name === "ZodError" &&
    "issues" in error &&
    Array.isArray(error.issues)
  ) {
    return error.issues as ReadonlyArray<{ path?: unknown; message?: unknown }>;
  }
  return null;
}

function formatZodErrorIssues(error: unknown): string | null {
  const issues = getZodIssues(error);
  if (!issues || issues.length === 0) return null;

  const lines: string[] = [];
  for (const issue of issues) {
    if (typeof issue.message !== "string") continue;
    const message = issue.message.trim();
    if (!message) continue;

    const rawPath = Array.isArray(issue.path)
      ? issue.path
          .filter((part) => part !== undefined && part !== null && part !== "")
          .map(String)
          .join(".")
      : "";
    const label = rawPath ? formatValidationField(rawPath) : "";
    lines.push(label ? `${label}: ${message}` : message);
  }

  return lines.length > 0 ? lines.join("; ") : null;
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

  if (isTrpcZodValidationError(error)) {
    const validationMessage = formatTrpcZodValidationDescription(error);
    const formatted = validationMessage
      ? formatValidationDescription(validationMessage)
      : "";
    return formatted || fallback;
  }

  const zodValidationMessage = formatZodErrorIssues(error);
  if (zodValidationMessage) return zodValidationMessage;

  const trpcCode = getTrpcErrorCode(error);
  if (error instanceof TRPCClientError && !trpcCode) return fallback;
  if (trpcCode === "FORBIDDEN") {
    const message = error.message.trim();
    if (
      !message ||
      message === trpcCode ||
      RAW_ERROR_TITLES.has(message.toLowerCase()) ||
      OPAQUE_FORBIDDEN_RE.test(message) ||
      (message.startsWith("[") && message.endsWith("]"))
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
  if (message.startsWith("[") && message.endsWith("]")) return fallback;

  return message;
}
