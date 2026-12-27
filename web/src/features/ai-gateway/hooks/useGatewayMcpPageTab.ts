import { useRouter } from "next/router";

import {
  GATEWAY_MCP_TABS,
  type GatewayMcpTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";

export function useGatewayMcpPageTab(): GatewayMcpTab {
  const router = useRouter();
  if (router.query.tab === GATEWAY_MCP_TABS.virtualServers) {
    return GATEWAY_MCP_TABS.virtualServers;
  }
  if (router.query.tab === GATEWAY_MCP_TABS.policies) {
    return GATEWAY_MCP_TABS.policies;
  }
  return GATEWAY_MCP_TABS.servers;
}
