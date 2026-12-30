import {
  GATEWAY_PROVIDER_DESCRIPTORS,
  GATEWAY_PROVIDER_NAMES,
} from "@/src/features/ai-gateway/constants/gatewayProviders";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";

export const providerLabels = Object.fromEntries(
  GATEWAY_PROVIDER_NAMES.map((provider) => [
    provider,
    GATEWAY_PROVIDER_DESCRIPTORS[provider].label,
  ]),
) as Record<GatewayProvider, string>;
