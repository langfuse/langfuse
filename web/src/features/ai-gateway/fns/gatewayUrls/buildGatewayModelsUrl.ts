import { GATEWAY_MODELS_TABS } from "@/src/features/ai-gateway/constants/gatewayModelsTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";

/** The Models tab, filtered to one provider connection and optionally to unpriced models. */
export function buildGatewayModelsUrl(
  organizationId: string,
  connectionId?: string,
  options?: { priceFilter?: GatewayModelPriceFilter },
) {
  const params = new URLSearchParams({ tab: GATEWAY_MODELS_TABS.models });
  if (connectionId) params.set("connectionId", connectionId);
  if (options?.priceFilter === "unpriced") params.set("price", "unpriced");

  return `${buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.models)}?${params.toString()}`;
}
