import {
  type GatewayAnalyticsView,
  resolveGatewayAnalyticsView,
} from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/fns/resolveGatewayAnalyticsView";
import { useGatewayAnalyticsLabels } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsLabels";
import { useHasGatewayUsageHistory } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useHasGatewayUsageHistory";
import { GATEWAY_OVERVIEW_TABS } from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";
import { useGatewayOverviewTab } from "@/src/features/ai-gateway/hooks/useGatewayOverviewTab";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useHasGatewayConnections } from "@/src/features/ai-gateway/hooks/useHasGatewayConnections";
import { api } from "@/src/utils/api";

/** What the Overview analytics show: a notice, an empty state, or the dashboard. */
export function useGatewayAnalyticsView(
  organizationId: string,
): GatewayAnalyticsView {
  const { isIngestionConfigured, isRecording, isSetupStatusPending, showMcp } =
    useGatewaySettingsAccess(organizationId);
  const activeTab = useGatewayOverviewTab(showMcp);
  const isMcpTab = activeTab === GATEWAY_OVERVIEW_TABS.mcp;
  const { hasGatewayKeys, isPending: isLabelsPending } =
    useGatewayAnalyticsLabels(organizationId);
  const canQueryAnalytics =
    isIngestionConfigured === true && isRecording !== false;
  const mcpServersQuery = api.aiGateway.mcp.list.useQuery(
    { orgId: organizationId, page: 0, limit: 1 },
    {
      enabled: isMcpTab && canQueryAnalytics,
      meta: { silentAllErrors: true },
    },
  );
  const hasConnections = useHasGatewayConnections(organizationId);
  const hasUpstream = isMcpTab
    ? getHasMcpServers(mcpServersQuery)
    : hasConnections;
  const hasUsageHistory = useHasGatewayUsageHistory({
    organizationId,
    tab: activeTab,
    enabled:
      canQueryAnalytics && (hasUpstream === false || hasGatewayKeys === false),
  });

  return resolveGatewayAnalyticsView({
    activeTab,
    isIngestionConfigured,
    isRecording,
    isSetupStatusPending,
    isLabelsPending,
    hasUpstream,
    hasGatewayKeys,
    hasUsageHistory,
  });
}

function getHasMcpServers(query: {
  isError: boolean;
  data: { organizationCount: number } | undefined;
}) {
  if (query.isError) return true;
  if (!query.data) return undefined;
  return query.data.organizationCount > 0;
}
