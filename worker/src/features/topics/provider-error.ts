/* eslint-disable @typescript-eslint/no-use-before-define */
import {
  TOPICS_MODEL_SLOT_DETAILS,
  type TopicsModelSlotName,
} from "@langfuse/shared/topics";
import { EvaluatorBlockReason } from "@prisma/client";
import { z } from "zod";
import {
  classifyEvaluatorLlmError,
  getLLMErrorInfo,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import {
  getTopicTextResponseMetadata,
  pauseTopicsModels,
  type TopicsModel,
} from "@langfuse/shared/topics/server";

type TopicsProviderErrorReason =
  | "authentication"
  // The project's saved models are missing or differ from a frozen request.
  | "configuration"
  | "rate_limit"
  | "timeout"
  | "invalid_output"
  | "content_filter"
  | "context_length_exceeded"
  | "invalid_input"
  | "provider_error";

/** Telemetry only; the user-facing message stays generic. */
export type TopicProviderErrorDetails = {
  httpStatus?: number;
};

export class TopicsProviderUnavailable extends Error {
  /** Set when the connection or model cannot work until a user fixes it. */
  readonly blockReason: EvaluatorBlockReason | null;

  constructor(
    message: string,
    readonly reason: TopicsProviderErrorReason = "provider_error",
    readonly slot?: TopicsModelSlotName,
    readonly details: TopicProviderErrorDetails = {},
    blockReason?: EvaluatorBlockReason | null,
  ) {
    super(message);
    this.blockReason =
      blockReason ??
      (reason === "authentication"
        ? EvaluatorBlockReason.LLM_CONNECTION_AUTH_INVALID
        : null);
  }
}

/** Provider bodies and exception messages can echo credentials or trace content. */
export function topicProviderError(
  error: unknown,
  model: Pick<TopicsModel, "slot" | "provider" | "model">,
): TopicsProviderUnavailable {
  let current = error;
  let status: number | undefined;
  let reason: TopicsProviderErrorReason = "provider_error";
  for (
    let depth = 0;
    depth < 4 && current && typeof current === "object";
    depth++
  ) {
    const record = current as Record<string, unknown>;
    const candidate = record.statusCode ?? record.status;
    if (typeof candidate === "number" && candidate >= 400 && candidate <= 599) {
      status = candidate;
      if (status === 401 || status === 402 || status === 403)
        reason = "authentication";
      else if (status === 400 || status === 413 || status === 422)
        reason = "invalid_input";
      else if (status === 429) reason = "rate_limit";
      else if (status === 408 || status === 504) reason = "timeout";
      else reason = "provider_error";
      break;
    }
    if (record.name === "AbortError" || record.name === "TimeoutError")
      reason = "timeout";
    if (record.name === "CredentialsProviderError") reason = "authentication";
    if (
      record.name === "AI_NoObjectGeneratedError" ||
      record.name === "AI_NoOutputGeneratedError" ||
      record.name === "AI_TypeValidationError" ||
      record.name === "AI_JSONParseError" ||
      record.name === "SyntaxError" ||
      record.name === "ZodError"
    )
      reason = "invalid_output";
    // AI_RetryError keeps the final provider error in lastError, not cause.
    current = record.cause ?? record.lastError;
  }
  // Same pause policy as evaluators; any other authentication failure (e.g. missing AWS credentials) still pauses.
  const blockReason = classifyEvaluatorLlmError(error)?.blockReason;
  const subject = `The ${TOPICS_MODEL_SLOT_DETAILS[model.slot].label.toLowerCase()} model ${model.model} on LLM connection "${model.provider}"`;
  if (
    contentFilterErrorSchema.safeParse(
      getLLMErrorInfo(error)?.providerError?.data,
    ).success ||
    getTopicTextResponseMetadata(error)?.[
      "langfuse.topics.response.finish_reason"
    ] === "content-filter"
  )
    return new TopicsProviderUnavailable(
      `${subject} declined the request because of its content filter. You can retry or choose another model.`,
      "content_filter",
      model.slot,
      providerErrorDetails(error, status),
      blockReason,
    );
  if (
    reason === "invalid_input" &&
    !blockReason &&
    isContextLengthExceededError(error)
  )
    reason = "context_length_exceeded";
  const failed = `${subject} failed${status ? ` (HTTP ${status})` : ""}.`;
  // The message names the actual failure; a generic credentials hint misleads for output or rate-limit errors.
  const message = {
    authentication: `${failed} Check the connection's credentials and billing.`,
    context_length_exceeded: `${subject} rejected the request because the input exceeded its context window. Choose a model with a larger context window.`,
    invalid_input: `${failed} The provider rejected the request; check that the model ID supports it.`,
    rate_limit: `${failed} The provider rate-limited the request. Try again later.`,
    timeout: `${failed} The request timed out. Try again later.`,
    invalid_output: `${subject} returned no usable structured output. Resume interrupted stages to retry, or choose another model.`,
    configuration: `${failed} Check the Topics model settings.`,
    provider_error: `${failed} Check the model ID and provider availability.`,
  }[reason];
  return new TopicsProviderUnavailable(
    message,
    reason,
    model.slot,
    providerErrorDetails(error, status),
    blockReason,
  );
}

const contentFilterErrorSchema = z.object({
  error: z.object({ code: z.literal("content_filter") }),
});

const CONTEXT_LENGTH_ERROR_CODES = new Set([
  "context_length_exceeded",
  "context_window_exceeded",
  "prompt_too_long",
  "input_too_long",
]);

const CONTEXT_LENGTH_ERROR_PATTERNS = [
  /\bcontext[_\s-]?(?:length|window)[_\s-]?exceeded(?:error)?\b/i,
  /\b(?:model|endpoint)'?s maximum (?:context|prompt) length (?:is|of) \d+/i,
  /\bmaximum context length (?:is|of) \d+ tokens\b/i,
  /\btoo large for model with \d+ maximum context length\b/i,
  /\bexceeds? (?:the )?(?:(?:model|endpoint)'?s )?(?:maximum )?context (?:length|window|limit)\b/i,
  /\binput length and [`'"]?max_tokens[`'"]? exceed context limit\b/i,
  /\bprompt is too long:\s*\d+\s+tokens\b/i,
  /\binput is too long for requested model\b/i,
  /\b(?:prompt|input)\s+tokens?\s+limit\s+exceeded\b/i,
  /\b(?:input|prompt)\s+token(?:s|\s+count)\b[^.\n]{0,30}\bexceeds?\b[^.\n]{0,30}\b(?:max(?:imum)?|limit)\b/i,
  /\bprompt exceeds the maximum number of tokens\b/i,
  /\btoo many input tokens\b/i,
];

function toRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseJsonRecord(text: string): Record<string, unknown> | undefined {
  try {
    return toRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function hasContextLengthSignal(codes: string[], messages: string[]): boolean {
  if (codes.some((code) => CONTEXT_LENGTH_ERROR_CODES.has(code.toLowerCase())))
    return true;
  return messages.some((text) =>
    CONTEXT_LENGTH_ERROR_PATTERNS.some((pattern) => pattern.test(text)),
  );
}

function collectDataSignals(
  value: unknown,
  codes: string[],
  messages: string[],
): void {
  const data = toRecord(value);
  if (!data) return;
  const nestedError = toRecord(data.error);
  for (const candidate of [data, nestedError]) {
    if (!candidate) continue;
    for (const key of ["code", "type"]) {
      const field = candidate[key];
      if (typeof field === "string") codes.push(field);
    }
    if (typeof candidate.message === "string") messages.push(candidate.message);
  }
}

function collectResponseBodySignals(
  responseBody: unknown,
  codes: string[],
  messages: string[],
): void {
  if (typeof responseBody !== "string") return;
  // Parse structured JSON fields rather than scanning raw responseBody text, which may echo request parameters.
  collectDataSignals(parseJsonRecord(responseBody), codes, messages);
}

function isContextLengthExceededError(error: unknown): boolean {
  const codes: string[] = [];
  const messages: string[] = [];

  const providerError = getLLMErrorInfo(error)?.providerError;
  if (providerError) {
    if (typeof providerError.message === "string")
      messages.push(providerError.message);
    collectDataSignals(providerError.data, codes, messages);
    collectResponseBodySignals(providerError.responseBody, codes, messages);
  }

  let current = error;
  for (
    let depth = 0;
    depth < 4 && current && typeof current === "object";
    depth++
  ) {
    const record = current as Record<string, unknown>;
    if (typeof record.code === "string") codes.push(record.code);
    if (typeof record.message === "string") messages.push(record.message);
    collectDataSignals(record.data, codes, messages);
    collectResponseBodySignals(record.responseBody, codes, messages);
    current = record.cause ?? record.lastError;
  }

  return hasContextLengthSignal(codes, messages);
}

/** Provider error strings can echo request/response content; retain only status. */
function providerErrorDetails(
  error: unknown,
  status: number | undefined,
): TopicProviderErrorDetails {
  const provider = getLLMErrorInfo(error)?.providerError;
  const httpStatus = provider?.statusCode ?? status;
  return httpStatus ? { httpStatus } : {};
}

/** The provider rejected the connection or model until a user fixes it, e.g. credentials, billing, or a missing model. */
export function isRejectedConnection(
  error: unknown,
): error is TopicsProviderUnavailable & { blockReason: EvaluatorBlockReason } {
  return (
    error instanceof TopicsProviderUnavailable && error.blockReason !== null
  );
}

function rejectedConnectionBlock(
  error: TopicsProviderUnavailable & { blockReason: EvaluatorBlockReason },
) {
  return {
    blockReason: error.blockReason,
    blockMessage: `${error.message} Automatic processing was paused. Fix the connection or model, then turn automatic processing back on.`,
  };
}

/** Turns automatic processing off; a failed write is logged, not rethrown. */
export async function pauseForRejectedConnection(
  projectId: string,
  error: TopicsProviderUnavailable & { blockReason: EvaluatorBlockReason },
): Promise<void> {
  try {
    // Concurrent failing jobs reach here too; count only the one that paused.
    if (await pauseTopicsModels(projectId, rejectedConnectionBlock(error)))
      recordIncrement("langfuse.topics.paused", 1, {
        reason: error.blockReason,
      });
  } catch (pauseError) {
    logger.error("Failed to pause Topics after a rejected connection", {
      projectId,
      error:
        pauseError instanceof Error ? pauseError.message : String(pauseError),
    });
  }
}
