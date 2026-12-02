/* eslint-disable @repo/export-rules */
import { resolveGatewayModelApiFormats } from "@/src/features/ai-gateway/fns/resolveGatewayModelApiFormats";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

const apiFormatLabels = {
  "openai.responses": "OpenAI Responses",
  "openai.chat-completions": "OpenAI Chat Completions",
  "openai.decisions": "OpenAI Decisions",
  "openai.embeddings": "OpenAI Embeddings",
  "anthropic.messages": "Anthropic Messages",
} as const satisfies Record<GatewayApiFormat, string>;

/**
 * `reportedFormats` are the formats the provider's catalog lists the model for.
 * `customBaseUrl` marks an OpenAI connection behind a non-preset base URL: an
 * OpenAI-compatible server may serve any kind of model, so its formats are not
 * guessed.
 */
export function getGatewayModelApiFormats(
  provider: GatewayProvider,
  modelId: string,
  reportedFormats?: readonly GatewayApiFormat[],
  customBaseUrl?: boolean,
): ApiFormat[] {
  if (!reportedFormats && provider === "OPENAI" && customBaseUrl) return [];
  return resolveGatewayModelApiFormats(provider, modelId, reportedFormats).map(
    (apiFormat) => apiFormatLabels[apiFormat],
  );
}

export type ApiFormat = (typeof apiFormatLabels)[GatewayApiFormat];

/** Every API format label, in display order. */
export const gatewayApiFormatLabels: readonly ApiFormat[] =
  Object.values(apiFormatLabels);
