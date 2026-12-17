import { createHash } from "node:crypto";

import {
  assertLlmProviderHostAllowed,
  createSecureLlmFetch,
  fetchWithoutBaggage,
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";

const ANTHROPIC_API_KEY_HEADER = "x-api-key";
const AZURE_API_KEY_HEADER = "api-key";
const GATEWAY_HOP_HEADER = "langfuse-gateway-hop";
const HOP_TOKEN_DOMAIN = "langfuse-gateway-hop-v1";
const FALLBACK_HOP_TOKEN = "0000000000000000";

function getDeploymentHopToken() {
  const serviceKey = env.LANGFUSE_AI_GATEWAY_SERVICE_KEY;
  if (!serviceKey) return FALLBACK_HOP_TOKEN;
  return createHash("sha256")
    .update(`${HOP_TOKEN_DOMAIN}\n`)
    .update(serviceKey)
    .digest("hex")
    .slice(0, 16);
}

const allowlistedFetch: typeof fetch = async (input, init) => {
  assertLlmProviderHostAllowed(
    new URL(input instanceof Request ? input.url : input).hostname,
  );
  return fetchWithoutBaggage(input, init);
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
  hopChain?: string;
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
  const ownToken = getDeploymentHopToken();
  const hopValue = params.hopChain
    ? `${params.hopChain},${ownToken}`
    : ownToken;
  return (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    // Marks outbound custom-endpoint traffic with this deployment's hop token so
    // the same AI Gateway rejects self-loops on hop 1 while chains across
    // distinct deployments continue to work.
    headers.set(GATEWAY_HOP_HEADER, hopValue);
    return secureFetch(input, { ...init, headers });
  };
}
