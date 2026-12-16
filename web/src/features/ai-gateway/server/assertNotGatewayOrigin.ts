import { InvalidRequestError } from "@langfuse/shared";

import { env } from "@/src/env.mjs";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { getProductBaseUrl } from "@/src/utils/base-url";

/**
 * Rejects URLs whose origin matches this deployment's AI Gateway public origin
 * so neither provider connections nor upstream MCP servers can point back at
 * the gateway itself.
 */
export function assertNotGatewayOrigin(url: string, errorMessage: string) {
  let targetOrigin: string;
  let gatewayOrigin: string;
  try {
    targetOrigin = new URL(url).origin;
    gatewayOrigin = new URL(
      getGatewayBaseUrl(
        getProductBaseUrl(),
        env.LANGFUSE_AI_GATEWAY_PUBLIC_URL,
      ),
    ).origin;
  } catch {
    return;
  }
  if (targetOrigin === gatewayOrigin) {
    throw new InvalidRequestError(errorMessage);
  }
}
