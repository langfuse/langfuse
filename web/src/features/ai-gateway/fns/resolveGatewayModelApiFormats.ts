import { isAlibabaEmbeddingModel } from "@/src/features/ai-gateway/fns/isAlibabaEmbeddingModel";
import { getBedrockModelApiFormats } from "@/src/features/ai-gateway/fns/getBedrockModelApiFormats";
import { isGeminiEmbeddingModel } from "@/src/features/ai-gateway/fns/isGeminiEmbeddingModel";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const OPENAI_DEFAULT_FORMATS: readonly GatewayApiFormat[] = [
  "openai.responses",
  "openai.chat-completions",
];

const MULTI_API_DEFAULT_FORMATS: readonly GatewayApiFormat[] = [
  "openai.responses",
  "openai.chat-completions",
  "anthropic.messages",
];

const AZURE_DEFAULT_FORMATS: readonly GatewayApiFormat[] = [
  "openai.responses",
  "openai.chat-completions",
  "openai.embeddings",
  "anthropic.messages",
];

/**
 * Resolves the gateway API formats a model serves, preferring formats reported
 * by the provider's catalog and falling back to per-provider defaults.
 */
export function resolveGatewayModelApiFormats(
  provider: GatewayProvider,
  modelId: string,
  reportedFormats?: readonly GatewayApiFormat[],
): readonly GatewayApiFormat[] {
  if (reportedFormats) return reportedFormats;
  switch (provider) {
    case "OPENAI":
    case "XAI":
      return OPENAI_DEFAULT_FORMATS;
    case "ANTHROPIC":
      return ["anthropic.messages"];
    case "OPENROUTER":
    case "VERCEL":
      return MULTI_API_DEFAULT_FORMATS;
    // Unlisted Azure deployments and custom Fireworks models do not indicate
    // which format they serve.
    case "AZURE":
    case "FIREWORKS":
      return AZURE_DEFAULT_FORMATS;
    case "GOOGLE_AI_STUDIO":
      return [
        isGeminiEmbeddingModel(modelId)
          ? "openai.embeddings"
          : "openai.chat-completions",
      ];
    case "VERTEX":
      return ["openai.chat-completions"];
    case "BEDROCK":
      return getBedrockModelApiFormats(modelId);
    case "ALIBABA_CLOUD":
      return isAlibabaEmbeddingModel(modelId)
        ? ["openai.embeddings"]
        : MULTI_API_DEFAULT_FORMATS;
  }
}
