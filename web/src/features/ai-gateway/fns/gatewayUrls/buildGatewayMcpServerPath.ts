import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import type { GatewayMcpDetailTab } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

export function buildGatewayMcpServerPath(
  organizationId: string,
  target: string | { newVirtual: true },
  options?: {
    tab?: GatewayMcpDetailTab;
  },
) {
  const mcpBasePath = buildGatewayPagePath(
    organizationId,
    GATEWAY_PAGE_SLUGS.mcp,
  );
  if (typeof target !== "string") {
    return `${mcpBasePath}/virtual/new`;
  }
  const basePath = `${mcpBasePath}/${encodeURIComponent(target)}`;
  if (!options?.tab) return basePath;
  const params = new URLSearchParams({ tab: options.tab });
  return `${basePath}?${params.toString()}`;
}
