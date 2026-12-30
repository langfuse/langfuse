import { useRouter } from "next/router";

import {
  GATEWAY_OVERVIEW_TABS,
  type GatewayOverviewTab,
} from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";

export function useGatewayOverviewTab(showMcp: boolean): GatewayOverviewTab {
  const router = useRouter();
  if (showMcp && router.query.tab === GATEWAY_OVERVIEW_TABS.mcp) {
    return GATEWAY_OVERVIEW_TABS.mcp;
  }
  return GATEWAY_OVERVIEW_TABS.llm;
}
