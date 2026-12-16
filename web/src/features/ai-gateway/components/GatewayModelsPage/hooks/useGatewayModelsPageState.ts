import { useRouter } from "next/router";

import {
  GATEWAY_MODELS_TABS,
  type GatewayModelsTab,
} from "@/src/features/ai-gateway/constants/gatewayModelsTabs";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";

/** The Models page tab, connection filter, and price filter, read from the URL. */
export function useGatewayModelsPageState(): {
  activeTab: GatewayModelsTab;
  connectionId: string | undefined;
  priceFilter: GatewayModelPriceFilter;
} {
  const router = useRouter();
  const { tab, connectionId, price } = router.query;

  return {
    activeTab: toGatewayModelsTab(tab),
    connectionId: typeof connectionId === "string" ? connectionId : undefined,
    priceFilter: price === "unpriced" ? "unpriced" : "all",
  };
}

function toGatewayModelsTab(
  tab: string | string[] | undefined,
): GatewayModelsTab {
  if (tab === GATEWAY_MODELS_TABS.models) return GATEWAY_MODELS_TABS.models;
  if (tab === GATEWAY_MODELS_TABS.virtualModels) {
    return GATEWAY_MODELS_TABS.virtualModels;
  }
  if (tab === GATEWAY_MODELS_TABS.policies) return GATEWAY_MODELS_TABS.policies;
  if (tab === GATEWAY_MODELS_TABS.rateLimits) {
    return GATEWAY_MODELS_TABS.rateLimits;
  }
  return GATEWAY_MODELS_TABS.providers;
}
