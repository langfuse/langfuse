import {
  GATEWAY_OVERVIEW_TABS,
  type GatewayOverviewTab,
} from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";

export type GatewayAnalyticsView =
  | "notSetUp"
  | "notRecorded"
  | "noConnections"
  | "noMcpServers"
  | "noKeys"
  | "loading"
  | "dashboard";

const MISSING_UPSTREAM_VIEWS = {
  [GATEWAY_OVERVIEW_TABS.llm]: "noConnections",
  [GATEWAY_OVERVIEW_TABS.mcp]: "noMcpServers",
} as const satisfies Record<GatewayOverviewTab, GatewayAnalyticsView>;

/**
 * Asks for the tab's upstream first, a provider connection on LLM or an MCP
 * server on MCP, then for a gateway key. Inputs are undefined while they load.
 */
export function resolveGatewayAnalyticsView({
  activeTab,
  isIngestionConfigured,
  isRecording,
  isSetupStatusPending,
  isLabelsPending,
  hasUpstream,
  hasGatewayKeys,
  hasUsageHistory,
}: {
  activeTab: GatewayOverviewTab;
  isIngestionConfigured: boolean | undefined;
  isRecording: boolean | undefined;
  isSetupStatusPending: boolean;
  isLabelsPending: boolean;
  hasUpstream: boolean | undefined;
  hasGatewayKeys: boolean | undefined;
  hasUsageHistory: boolean | undefined;
}): GatewayAnalyticsView {
  if (isIngestionConfigured === false) return "notSetUp";
  if (isRecording === false) return "notRecorded";

  if (isIngestionConfigured) {
    if (hasUpstream === undefined) return "loading";
    // Deleted connections, servers or keys leave their usage behind, which the dashboard still shows.
    if (!hasUpstream || hasGatewayKeys === false) {
      if (hasUsageHistory === undefined) return "loading";
      if (!hasUsageHistory) {
        return hasUpstream ? "noKeys" : MISSING_UPSTREAM_VIEWS[activeTab];
      }
    }
  }
  return isSetupStatusPending || isLabelsPending ? "loading" : "dashboard";
}
