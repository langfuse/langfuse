import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import {
  GATEWAY_MCP_TABS,
  type GatewayMcpTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

export function buildGatewayMcpTabs(
  organizationId: string,
  activeTab: GatewayMcpTab,
  canManageGateway: boolean,
): PageTabsProps {
  const href = buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.mcp);
  return {
    activeTab,
    tabs: [
      { value: GATEWAY_MCP_TABS.servers, label: "Servers", href },
      {
        value: GATEWAY_MCP_TABS.virtualServers,
        label: "Virtual servers",
        href,
        querySelector: () => ({ tab: GATEWAY_MCP_TABS.virtualServers }),
      },
      ...(canManageGateway
        ? [
            {
              value: GATEWAY_MCP_TABS.policies,
              label: "Access policies",
              href,
              querySelector: () => ({ tab: GATEWAY_MCP_TABS.policies }),
            },
          ]
        : []),
    ],
  };
}
