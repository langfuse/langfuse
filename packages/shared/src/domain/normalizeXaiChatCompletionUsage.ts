const XAI_MODEL_PATTERN = /^(?:xai\/|x-ai\/)?grok-/i;

/**
 * xAI's Chat Completions usage counts cached tokens inside
 * `prompt_tokens_details.text_tokens` and leaves reasoning tokens out of
 * `completion_tokens`. Ingestion subtracts every detail from its parent count,
 * so both are brought to OpenAI's meaning, as the AI gateway does in
 * `ai-gateway/src/providers/usage/xai.rs`. Other usage is returned unchanged.
 */
export function normalizeXaiChatCompletionUsage(
  model: unknown,
  usage: unknown,
): unknown {
  if (typeof model !== "string" || !XAI_MODEL_PATTERN.test(model)) {
    return usage;
  }
  if (typeof usage !== "object" || usage === null) return usage;

  const fields = usage as Record<string, unknown>;
  const { prompt_tokens, completion_tokens, total_tokens } = fields;
  if (
    !isCount(prompt_tokens) ||
    !isCount(completion_tokens) ||
    !isCount(total_tokens)
  ) {
    return usage;
  }

  const normalized: Record<string, unknown> = { ...fields };
  const promptDetails = fields.prompt_tokens_details;
  if (
    typeof promptDetails === "object" &&
    promptDetails !== null &&
    "text_tokens" in promptDetails
  ) {
    const details: Record<string, unknown> = { ...promptDetails };
    delete details.text_tokens;
    normalized.prompt_tokens_details = details;
  }

  const reasoning = (
    fields.completion_tokens_details as Record<string, unknown> | undefined
  )?.reasoning_tokens;
  // The gateway uploads usage it already normalized under the Grok model name;
  // only a total that still counts reasoning apart from the completion is xAI's.
  if (
    isCount(reasoning) &&
    total_tokens >= prompt_tokens + completion_tokens + reasoning
  ) {
    normalized.completion_tokens = completion_tokens + reasoning;
  }

  return normalized;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
