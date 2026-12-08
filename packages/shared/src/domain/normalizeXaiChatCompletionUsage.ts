const XAI_MODEL_PATTERN = /^(?:xai\/|x-ai\/)?grok-/i;

type ChatCompletionUsage = Record<string, unknown> & {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

/**
 * xAI's Chat Completions usage counts cached tokens inside
 * `prompt_tokens_details.text_tokens` and leaves reasoning tokens out of
 * `completion_tokens`. Ingestion subtracts every detail from its parent count,
 * so both are brought to OpenAI's meaning, as the AI gateway's `xai.rs` does.
 * Other usage is returned unchanged.
 */
export function normalizeXaiChatCompletionUsage(
  model: unknown,
  usage: unknown,
): unknown {
  if (!isXaiModel(model) || !isChatCompletionUsage(usage)) return usage;
  return countReasoningAsCompletion(dropPromptTextTokens(usage));
}

function isXaiModel(model: unknown): boolean {
  return typeof model === "string" && XAI_MODEL_PATTERN.test(model);
}

function isChatCompletionUsage(usage: unknown): usage is ChatCompletionUsage {
  if (typeof usage !== "object" || usage === null) return false;
  const { prompt_tokens, completion_tokens, total_tokens } = usage as Record<
    string,
    unknown
  >;
  return (
    isCount(prompt_tokens) &&
    isCount(completion_tokens) &&
    isCount(total_tokens)
  );
}

function dropPromptTextTokens(usage: ChatCompletionUsage): ChatCompletionUsage {
  const details = usage.prompt_tokens_details;
  if (typeof details !== "object" || details === null) return usage;
  if (!("text_tokens" in details)) return usage;
  const promptDetails: Record<string, unknown> = { ...details };
  delete promptDetails.text_tokens;
  return { ...usage, prompt_tokens_details: promptDetails };
}

function countReasoningAsCompletion(
  usage: ChatCompletionUsage,
): ChatCompletionUsage {
  const { prompt_tokens, completion_tokens, total_tokens } = usage;
  const reasoning = (
    usage.completion_tokens_details as Record<string, unknown> | undefined
  )?.reasoning_tokens;
  // The gateway uploads usage it already normalized under the Grok model name;
  // only a total that still counts reasoning apart from the completion is xAI's.
  if (
    !isCount(reasoning) ||
    total_tokens < prompt_tokens + completion_tokens + reasoning
  ) {
    return usage;
  }
  return { ...usage, completion_tokens: completion_tokens + reasoning };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
