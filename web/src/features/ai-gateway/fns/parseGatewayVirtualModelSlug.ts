import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

/** Extracts the slug from a `router/<slug>` model ID, or null if not a virtual model reference. */
export function parseGatewayVirtualModelSlug(model: string): string | null {
  if (!model.toLowerCase().startsWith(GATEWAY_VIRTUAL_MODEL_PREFIX)) {
    return null;
  }
  const slug = model.slice(GATEWAY_VIRTUAL_MODEL_PREFIX.length);
  if (!slug || slug !== slug.trim()) {
    return null;
  }
  return slug.toLowerCase();
}
