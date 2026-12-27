import {
  GATEWAY_PROVIDER_DESCRIPTORS,
  GATEWAY_PROVIDER_NAMES,
} from "@/src/features/ai-gateway/constants/gatewayProviders";

export const GATEWAY_PROVIDER_OPTIONS = [...GATEWAY_PROVIDER_NAMES]
  .sort(
    (a, b) =>
      GATEWAY_PROVIDER_DESCRIPTORS[a].pickerOrder -
      GATEWAY_PROVIDER_DESCRIPTORS[b].pickerOrder,
  )
  .map((provider) => ({
    provider,
    hint: GATEWAY_PROVIDER_DESCRIPTORS[provider].hint,
  }));
