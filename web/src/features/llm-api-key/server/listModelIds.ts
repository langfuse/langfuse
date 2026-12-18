import { z } from "zod/v4";

import { LLMAdapter } from "@langfuse/shared";
import {
  createSecureLlmFetch,
  toAnthropicBaseURL,
  trimTrailingSlashes,
} from "@langfuse/shared/src/server";

const DEFAULT_BASE_URLS = {
  [LLMAdapter.OpenAI]: "https://api.openai.com/v1",
  [LLMAdapter.Anthropic]: "https://api.anthropic.com/v1",
} as const;
const ANTHROPIC_API_VERSION = "2023-06-01";
const MODEL_LIST_TIMEOUT_MS = 10_000;
const modelListSchema = z.object({
  data: z.array(z.object({ id: z.string() })),
});

/**
 * The model ids the endpoint lists for this key, requested with the same auth
 * the completion calls send. `null` when the endpoint gives no model list.
 */
export async function listModelIds(params: {
  adapter: ModelListAdapter;
  secretKey: string;
  baseURL?: string | null;
  extraHeaders?: Record<string, string>;
}): Promise<string[] | null> {
  const extraHeaders = params.extraHeaders ?? {};
  const secureFetch = createSecureLlmFetch({
    logContext: "LLM connection test",
    additionalSensitiveHeaders: ["x-api-key", ...Object.keys(extraHeaders)],
  });
  try {
    const response = await secureFetch(
      `${getApiBaseURL(params.adapter, params.baseURL)}/models`,
      {
        method: "GET",
        headers: buildHeaders(
          getAuthHeaders(params.adapter, params.secretKey),
          extraHeaders,
        ),
        signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const parsed = modelListSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.data.map((model) => model.id) : null;
  } catch {
    // The completion test reports base URL, network and timeout errors itself.
    return null;
  }
}

function getApiBaseURL(adapter: ModelListAdapter, baseURL?: string | null) {
  switch (adapter) {
    case LLMAdapter.OpenAI:
      return baseURL
        ? trimTrailingSlashes(baseURL)
        : DEFAULT_BASE_URLS[adapter];
    case LLMAdapter.Anthropic:
      return toAnthropicBaseURL(baseURL) ?? DEFAULT_BASE_URLS[adapter];
  }
}

function getAuthHeaders(
  adapter: ModelListAdapter,
  secretKey: string,
): Record<string, string> {
  switch (adapter) {
    case LLMAdapter.OpenAI:
      return { authorization: `Bearer ${secretKey}` };
    case LLMAdapter.Anthropic:
      return {
        "x-api-key": secretKey,
        "anthropic-version": ANTHROPIC_API_VERSION,
      };
  }
}

/** Extra headers override the defaults, as they do on completion calls. */
function buildHeaders(
  authHeaders: Record<string, string>,
  extraHeaders: Record<string, string>,
) {
  const headers = new Headers(authHeaders);
  for (const [name, value] of Object.entries(extraHeaders)) {
    headers.set(name, value);
  }
  return headers;
}

type ModelListAdapter = LLMAdapter.OpenAI | LLMAdapter.Anthropic;
