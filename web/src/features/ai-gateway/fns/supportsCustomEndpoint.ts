import type {
  GatewayCustomEndpointProvider,
  GatewayProvider,
} from "@/src/features/ai-gateway/types/gatewayProvider";
import { isGatewayApiFamily } from "@/src/features/ai-gateway/fns/isGatewayApiFamily";

/**
 * OpenAI and Anthropic connections may point at a compatible proxy, OpenRouter
 * connections at another OpenRouter endpoint such as its EU one, and Fireworks
 * connections at its US-only endpoint or a compatible proxy.
 */
export function supportsCustomEndpoint(
  provider: GatewayProvider,
): provider is GatewayCustomEndpointProvider {
  return (
    isGatewayApiFamily(provider) ||
    provider === "OPENROUTER" ||
    provider === "FIREWORKS"
  );
}
