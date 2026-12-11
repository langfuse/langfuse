import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import type { GatewayMcpDetailTab } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

export function buildGatewayMcpServerPath(
  organizationId: string,
  serverId: string,
  options?: {
    tab?: GatewayMcpDetailTab;
    created?: boolean;
  },
) {
  const basePath = `${buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.mcp)}/${encodeURIComponent(serverId)}`;
  const params = new URLSearchParams();
  if (options?.tab) {
    params.set("tab", options.tab);
  }
  if (options?.created) {
    params.set("created", "1");
  }
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}
