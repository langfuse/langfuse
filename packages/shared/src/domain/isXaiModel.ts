const XAI_MODEL_PATTERN = /^(?:xai\/|x-ai\/)?grok-/i;

/** Whether a model name refers to an xAI Grok model, with or without a provider prefix. */
export function isXaiModel(model: unknown): boolean {
  return typeof model === "string" && XAI_MODEL_PATTERN.test(model);
}
