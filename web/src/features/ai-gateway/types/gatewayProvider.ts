import type { GATEWAY_PROVIDER_DESCRIPTORS } from "@/src/features/ai-gateway/constants/gatewayProviders";
import type { RouterOutputs } from "@/src/utils/api";

export type GatewayConnection =
  RouterOutputs["aiGateway"]["listConnections"]["data"][number];

export type GatewayProvider = keyof typeof GATEWAY_PROVIDER_DESCRIPTORS;

/**
 * The two client-facing API protocol families the gateway exposes. Providers
 * with their own hosts or multi-protocol endpoints route through these.
 */
export type GatewayApiFamily = "OPENAI" | "ANTHROPIC";

/** Providers whose connections may set a custom base URL and extra headers. */
export type GatewayCustomEndpointProvider = GatewayApiFamily | "OPENROUTER";
