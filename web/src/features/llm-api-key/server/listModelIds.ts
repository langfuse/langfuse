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
  /** Epoch ms after which no listing request may run. */
  deadline: number;
}): Promise<string[] | null> {
  const extraHeaders = params.extraHeaders ?? {};
  const isAnthropic = params.adapter === LLMAdapter.Anthropic;
  const discovery = isAnthropic
    ? anthropicModelDiscoveryAdapter
    : openAiModelDiscoveryAdapter;
  const secureFetch = createSecureLlmFetch({
    logContext: "LLM connection test",
    additionalSensitiveHeaders: ["x-api-key", ...Object.keys(extraHeaders)],
  });
  // Discovery sends its auth header last, but completion calls let extra headers override it.
  const fetcher: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(extraHeaders)) {
      headers.set(name, value);
    }
    const remainingMs = Math.max(0, params.deadline - Date.now());
    const deadlineSignal = AbortSignal.timeout(remainingMs);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, deadlineSignal])
      : deadlineSignal;
    return secureFetch(input, { ...init, headers, signal });
  };
  try {
    const result = await discovery.fetchCatalog({
      credential: params.secretKey,
      config: null,
      baseURL:
        (isAnthropic
          ? toAnthropicBaseURL(params.baseURL)
          : params.baseURL && trimTrailingSlashes(params.baseURL)) || null,
      extraHeaders,
      fetcher,
    });
    return result.success && result.models.length > 0
      ? result.models.map((model) => model.id)
      : null;
  } catch {
    // The completion test reports base URL, network and timeout errors itself.
    return null;
  }
}
