import { isOpenAiEmbeddingModel } from "@/src/features/ai-gateway/fns/isOpenAiEmbeddingModel";
import { resolveGatewayModelApiFormats } from "@/src/features/ai-gateway/fns/resolveGatewayModelApiFormats";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

/**
 * Resolves the API formats a virtual model target supports, using catalog-reported
 * formats when available and inferring OpenAI embedding models otherwise.
 */
export function getVirtualModelTargetApiFormats(
  provider: GatewayProvider,
  modelId: string,
  reportedFormats?: readonly GatewayApiFormat[],
): readonly GatewayApiFormat[] {
  if (reportedFormats && reportedFormats.length > 0) {
    return reportedFormats;
  }
  if (provider === "OPENAI" && isOpenAiEmbeddingModel(modelId)) {
    return ["openai.embeddings"];
  }
  return resolveGatewayModelApiFormats(provider, modelId);
}
