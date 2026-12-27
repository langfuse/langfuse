import { TRPCClientError } from "@trpc/client";

const RAW_TRPC_STATUS_MESSAGES = new Set([
  "PRECONDITION_FAILED",
  "Precondition Failed",
  "BAD_REQUEST",
  "Bad Request",
  "CONFLICT",
  "Conflict",
  "NOT_FOUND",
  "Not Found",
  "FORBIDDEN",
  "Forbidden",
  "UNAUTHORIZED",
  "Unauthorized",
  "INTERNAL_SERVER_ERROR",
  "Internal Server Error",
]);

const GENERIC_PRECONDITION_ERROR =
  "Couldn't reactivate this evaluator. Check its model and LLM connection configuration, then try again.";

const GENERIC_SERVER_ERROR =
  "Couldn't reactivate this evaluator right now. Please try again.";

function cleanServerMessage(raw: string): string | null {
  const trimmed = raw
    .replace(/\s*\(\/project\/[^)]+\)/g, "")
    .replace(/\s+before creating llm_as_judge evaluators\.?$/i, ".")
    .trim();

  if (!trimmed || RAW_TRPC_STATUS_MESSAGES.has(trimmed)) {
    return null;
  }

  return trimmed;
}

function formatPreconditionMessage(rawMessage: string): string {
  if (
    rawMessage.includes(
      "Only LLM and decision-model evaluators can be reactivated",
    )
  ) {
    return "Code evaluators can't be reactivated with a model test. Update and save the evaluator instead.";
  }

  if (rawMessage.includes("No default model or custom model configured")) {
    return "Couldn't reactivate this evaluator because no model is configured. Select a model or set a project default evaluation model, then try again.";
  }

  const missingKeyMatch = rawMessage.match(
    /API key for provider "([^"]+)" not found/i,
  );
  if (missingKeyMatch?.[1]) {
    return `Couldn't reactivate this evaluator because no LLM connection is configured for "${missingKeyMatch[1]}". Add the connection in LLM connections settings, then try again.`;
  }

  if (rawMessage.includes("No decision-model connection found")) {
    return "Couldn't reactivate this evaluator because no decision-model LLM connection is configured. Add a connection in LLM connections settings, then try again.";
  }

  const modelNotValidPrefix = rawMessage.match(
    /^Model configuration not valid for evaluator "[^"]+"\.\s*(.+)$/i,
  );
  if (modelNotValidPrefix?.[1]) {
    return (
      cleanServerMessage(modelNotValidPrefix[1]) ?? GENERIC_PRECONDITION_ERROR
    );
  }

  return cleanServerMessage(rawMessage) ?? GENERIC_PRECONDITION_ERROR;
}

export function formatReactivationError(error: unknown): string {
  if (!(error instanceof TRPCClientError)) {
    return GENERIC_SERVER_ERROR;
  }

  const code =
    typeof error.data?.code === "string" ? error.data.code : undefined;
  const httpStatus =
    typeof error.data?.httpStatus === "number"
      ? error.data.httpStatus
      : undefined;

  if (httpStatus === 412 || code === "PRECONDITION_FAILED") {
    return formatPreconditionMessage(error.message);
  }

  if (httpStatus === 409 || code === "CONFLICT") {
    return "This evaluator was updated elsewhere. Reload the page and try again.";
  }

  if (httpStatus === 404 || code === "NOT_FOUND") {
    return "This evaluator no longer exists or has been deleted.";
  }

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    code === "UNAUTHORIZED" ||
    code === "FORBIDDEN"
  ) {
    return "You don't have permission to reactivate this evaluator.";
  }

  if (httpStatus === 400 || code === "BAD_REQUEST") {
    return (
      cleanServerMessage(error.message) ??
      "Couldn't reactivate this evaluator. Review its configuration and try again."
    );
  }

  return GENERIC_SERVER_ERROR;
}

export function shouldReportReactivationError(error: unknown): boolean {
  if (!(error instanceof TRPCClientError)) {
    return true;
  }

  const code =
    typeof error.data?.code === "string" ? error.data.code : undefined;
  const httpStatus =
    typeof error.data?.httpStatus === "number"
      ? error.data.httpStatus
      : undefined;

  return httpStatus !== 412 && code !== "PRECONDITION_FAILED";
}
