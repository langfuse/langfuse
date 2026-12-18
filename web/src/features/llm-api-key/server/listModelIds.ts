import { anthropicModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/anthropic";
import { openAiModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/openAi";
import { LLMAdapter } from "@langfuse/shared";
import {
  createSecureLlmFetch,
  toAnthropicBaseURL,
  trimTrailingSlashes,
} from "@langfuse/shared/src/server";

/**
 * The model ids the endpoint lists for this key, discovered the way the AI
 * gateway discovers provider models. `null` when the endpoint gives no list.
 */
export async function listModelIds(params: {
  adapter: LLMAdapter.OpenAI | LLMAdapter.Anthropic;
  secretKey: string;
  baseURL?: string | null;
  extraHeaders?: Record<string, string>;
}): Promise<string[] | null> {
  const extraHeaders = params.extraHeaders ?? {};
  const isAnthropic = params.adapter === LLMAdapter.Anthropic;
  const discovery = isAnthropic
    ? anthropicModelDiscoveryAdapter
    : openAiModelDiscoveryAdapter;
  try {
    const result = await discovery.fetchCatalog({
      credential: params.secretKey,
      config: null,
      baseURL:
        (isAnthropic
          ? toAnthropicBaseURL(params.baseURL)
          : params.baseURL && trimTrailingSlashes(params.baseURL)) || null,
      extraHeaders,
      fetcher: createSecureLlmFetch({
        logContext: "LLM connection test",
        additionalSensitiveHeaders: ["x-api-key", ...Object.keys(extraHeaders)],
      }),
    });
    return result.success && result.models.length > 0
      ? result.models.map((model) => model.id)
      : null;
  } catch {
    // The completion test reports base URL, network and timeout errors itself.
    return null;
  }
}
