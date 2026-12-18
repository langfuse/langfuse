const BEDROCK_CLAUDE_MODEL_ID_PART = "anthropic.claude";

/**
 * Whether the model behind a Bedrock config is Claude, which decides the
 * InvokeModel routing and the Anthropic-only capabilities (thinking, effort,
 * tool search, prompt-cache checkpoints). Application inference profile ARNs
 * are opaque — the model cannot be inferred from the string — so callers pass
 * the operator-provided capability model id
 * (LANGFUSE_AI_MODEL_ID_FOR_CAPABILITIES) and the check runs against that
 * instead of the ARN. Without a hint the check reads the model id itself,
 * so standard Claude ids keep working unchanged.
 */
export function isBedrockClaudeModelId(
  modelId: string,
  capabilityModelId?: string,
): boolean {
  return (capabilityModelId ?? modelId).includes(BEDROCK_CLAUDE_MODEL_ID_PART);
}
