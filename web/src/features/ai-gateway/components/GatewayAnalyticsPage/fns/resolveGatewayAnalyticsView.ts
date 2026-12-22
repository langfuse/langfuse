import {
  GATEWAY_OVERVIEW_TABS,
  type GatewayOverviewTab,
} from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";

export type GatewayAnalyticsView =
  | "notSetUp"
  | "notRecorded"
  | "noKeys"
  | "noMcpServers"
  | "loading"
  | "dashboard";

/** Inputs are undefined while they load. */
export function resolveGatewayAnalyticsView({
  activeTab,
  isIngestionConfigured,
  isRecording,
  isSetupStatusPending,
  isLabelsPending,
  hasGatewayKeys,
  hasMcpServers,
  hasUsageHistory,
}: {
  activeTab: GatewayOverviewTab;
  isIngestionConfigured: boolean | undefined;
  isRecording: boolean | undefined;
  isSetupStatusPending: boolean;
  isLabelsPending: boolean;
  hasGatewayKeys: boolean | undefined;
  hasMcpServers: boolean | undefined;
  hasUsageHistory: boolean | undefined;
}): GatewayAnalyticsView {
  if (isIngestionConfigured === false) return "notSetUp";
  if (isRecording === false) return "notRecorded";

  if (activeTab === GATEWAY_OVERVIEW_TABS.mcp) {
    if (isIngestionConfigured) {
      if (hasMcpServers === undefined) return "loading";
      // Deleted servers or keys leave their usage behind, which the dashboard still shows.
      if (!hasMcpServers || hasGatewayKeys === false) {
        if (hasUsageHistory === undefined) return "loading";
        if (!hasUsageHistory) {
          return !hasMcpServers ? "noMcpServers" : "noKeys";
        }
      }
    }
    return isSetupStatusPending || isLabelsPending ? "loading" : "dashboard";
  }

  // Deleted keys leave their usage behind, which the dashboard still shows.
  if (isIngestionConfigured && hasGatewayKeys === false) {
    if (hasUsageHistory === undefined) return "loading";
    if (!hasUsageHistory) return "noKeys";
  }
  return isSetupStatusPending || isLabelsPending ? "loading" : "dashboard";
}
