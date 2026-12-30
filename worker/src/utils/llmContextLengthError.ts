import { z } from "zod";
import { getLLMErrorInfo } from "@langfuse/shared/src/server";

const providerErrorDataSchema = z.object({
  error: z
    .object({
      code: z.unknown().optional(),
      message: z.string().optional(),
    })
    .optional(),
  message: z.string().optional(),
});

const CONTEXT_LENGTH_ERROR_CODES = new Set([
  "context_length_exceeded",
  "context_window_exceeded",
  "prompt_too_long",
  "input_too_long",
]);

const CONTEXT_LENGTH_ERROR_PATTERNS = [
  /\bcontext[_\s-]?(?:length|window)[_\s-]?exceeded\b/i,
  /\bmaximum (?:context|prompt) length (?:is|of) \d+/i,
  /\bexceeds? (?:the )?(?:(?:model|endpoint)'?s )?(?:maximum )?context (?:length|window|limit)\b/i,
  /\binput length and [`'"]?max_tokens[`'"]? exceed context limit\b/i,
  /\b(?:prompt is too long:\s*\d+\s+tokens|input is too long for requested model|too many input tokens)\b/i,
  /\b(?:input|prompt) token(?:s| count)[^.\n]{0,30}exceeds?[^.\n]{0,30}(?:max(?:imum)?|limit)\b/i,
];

/** True when a provider rejected the request because the input exceeded the model's context window. */
export function isContextLengthExceededError(error: unknown): boolean {
  const providerError = getLLMErrorInfo(error)?.providerError;
  const parsed = providerErrorDataSchema.safeParse(providerError?.data);
  const data = parsed.success ? parsed.data : undefined;
  const code = data?.error?.code;
  if (
    typeof code === "string" &&
    CONTEXT_LENGTH_ERROR_CODES.has(code.toLowerCase())
  )
    return true;
  const messages = [
    providerError?.message,
    data?.error?.message,
    data?.message,
    error instanceof Error ? error.message : undefined,
  ];
  return messages.some(
    (text) =>
      typeof text === "string" &&
      CONTEXT_LENGTH_ERROR_PATTERNS.some((pattern) => pattern.test(text)),
  );
}
