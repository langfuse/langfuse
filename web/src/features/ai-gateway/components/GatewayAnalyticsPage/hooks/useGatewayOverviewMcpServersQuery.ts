import { GATEWAY_OVERVIEW_TABS } from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";
import { useGatewayOverviewTab } from "@/src/features/ai-gateway/hooks/useGatewayOverviewTab";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { api } from "@/src/utils/api";

/** The organization's MCP server count and gateway URL, loaded only on Overview's MCP tab. */
export function useGatewayOverviewMcpServersQuery(organizationId: string) {
  const { isIngestionConfigured, isRecording, showMcp } =
    useGatewaySettingsAccess(organizationId);
  const activeTab = useGatewayOverviewTab(showMcp);

  return api.aiGateway.mcp.list.useQuery(
    { orgId: organizationId, page: 0, limit: 1 },
    {
      enabled:
        activeTab === GATEWAY_OVERVIEW_TABS.mcp &&
        isIngestionConfigured === true &&
        isRecording !== false,
      meta: { silentAllErrors: true },
    },
  );
}
