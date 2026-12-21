import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import type { GatewayMcpDetailTab } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

export function buildGatewayMcpServerPath(
  organizationId: string,
  serverId: string,
  options?: {
    tab?: GatewayMcpDetailTab;
  },
) {
  const basePath = `${buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.mcp)}/${encodeURIComponent(serverId)}`;
  if (!options?.tab) return basePath;
  const params = new URLSearchParams({ tab: options.tab });
  return `${basePath}?${params.toString()}`;
}
