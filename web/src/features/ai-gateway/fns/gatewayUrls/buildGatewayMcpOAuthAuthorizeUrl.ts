import { GATEWAY_MCP_OAUTH_AUTHORIZE_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpDetailTab } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";

export function buildGatewayMcpOAuthAuthorizeUrl(params: {
  organizationId: string;
  serverId: string;
  tab: Extract<GatewayMcpDetailTab, "connect" | "settings">;
}): string {
  const query = new URLSearchParams({
    orgId: params.organizationId,
    serverId: params.serverId,
    tab: params.tab,
  });
  return `${GATEWAY_MCP_OAUTH_AUTHORIZE_PATH}?${query.toString()}`;
}
