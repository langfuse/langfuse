import {
  assertLlmProviderHostAllowed,
  createSecureLlmFetch,
} from "@langfuse/shared/src/server";

const ANTHROPIC_API_KEY_HEADER = "x-api-key";
const AZURE_API_KEY_HEADER = "api-key";
const GATEWAY_HOP_HEADER = "langfuse-gateway-hop";

const allowlistedFetch: typeof fetch = async (input, init) => {
  assertLlmProviderHostAllowed(
    new URL(input instanceof Request ? input.url : input).hostname,
  );
  return fetch(input, init);
};

/**
 * Bedrock's regional hosts and the official origins are fixed and may resolve
 * to private VPC-endpoint addresses, so they skip the private-address checks
 * but still respect the LLM host allowlist, as LLM connections and the gateway do.
 */
export function getGatewayFetch(params: {
  baseURL: string | null;
  extraHeaders: Record<string, string>;
  logContext: string;
  hop?: number;
}): typeof fetch {
  if (!params.baseURL) return allowlistedFetch;
  // A cross-origin redirect strips only `authorization`-style headers by
  // default, so the Anthropic and Azure keys and extra headers that can carry
  // proxy credentials are listed explicitly.
  const secureFetch = createSecureLlmFetch({
    logContext: params.logContext,
    additionalSensitiveHeaders: [
      ANTHROPIC_API_KEY_HEADER,
      AZURE_API_KEY_HEADER,
      ...Object.keys(params.extraHeaders),
    ],
  });
  const hopValue = String(params.hop ?? 1);
  return (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    // Marks outbound custom-endpoint traffic with a hop count so the AI Gateway
    // rejects recursive loops while still allowing a single gateway-to-gateway hop.
    headers.set(GATEWAY_HOP_HEADER, hopValue);
    return secureFetch(input, { ...init, headers });
  };
}
