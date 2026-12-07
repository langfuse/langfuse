import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

/** Formats a virtual model slug into its caller-facing `router/<slug>` model ID. */
export function formatGatewayVirtualModelSlug(slug: string) {
  return `${GATEWAY_VIRTUAL_MODEL_PREFIX}${slug}`;
}
