import { describe, expect, it } from "vitest";

import { GATEWAY_OVERVIEW_TABS } from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";
import { resolveGatewayAnalyticsView } from "./resolveGatewayAnalyticsView";

const baseLoaded = {
  isIngestionConfigured: true,
  isRecording: true,
  isSetupStatusPending: false,
  isLabelsPending: false,
};

describe("resolveGatewayAnalyticsView", () => {
  it("shows the first-request placeholder on LLM only when no key and no usage exist", () => {
    const withoutKeys = {
      ...baseLoaded,
      activeTab: GATEWAY_OVERVIEW_TABS.llm,
      hasGatewayKeys: false,
      hasMcpServers: undefined,
    };

    expect(
      resolveGatewayAnalyticsView({ ...withoutKeys, hasUsageHistory: false }),
    ).toBe("noKeys");
    expect(
      resolveGatewayAnalyticsView({ ...withoutKeys, hasUsageHistory: true }),
    ).toBe("dashboard");
    expect(
      resolveGatewayAnalyticsView({
        ...withoutKeys,
        hasUsageHistory: undefined,
      }),
    ).toBe("loading");
  });

  it("shows the MCP empty state on the MCP tab when no MCP servers and no MCP usage exist", () => {
    const withoutMcpServers = {
      ...baseLoaded,
      activeTab: GATEWAY_OVERVIEW_TABS.mcp,
      hasGatewayKeys: true,
      hasMcpServers: false,
    };

    expect(
      resolveGatewayAnalyticsView({
        ...withoutMcpServers,
        hasUsageHistory: false,
      }),
    ).toBe("noMcpServers");
    expect(
      resolveGatewayAnalyticsView({
        ...withoutMcpServers,
        hasGatewayKeys: false,
        hasUsageHistory: false,
      }),
    ).toBe("noMcpServers");
    expect(
      resolveGatewayAnalyticsView({
        ...withoutMcpServers,
        hasUsageHistory: true,
      }),
    ).toBe("dashboard");
    expect(
      resolveGatewayAnalyticsView({
        ...withoutMcpServers,
        hasMcpServers: undefined,
        hasUsageHistory: undefined,
      }),
    ).toBe("loading");
  });

  it("falls back to noKeys on the MCP tab when MCP servers exist without gateway keys or usage", () => {
    const withServersWithoutKeys = {
      ...baseLoaded,
      activeTab: GATEWAY_OVERVIEW_TABS.mcp,
      hasGatewayKeys: false,
      hasMcpServers: true,
    };

    expect(
      resolveGatewayAnalyticsView({
        ...withServersWithoutKeys,
        hasUsageHistory: false,
      }),
    ).toBe("noKeys");
    expect(
      resolveGatewayAnalyticsView({
        ...withServersWithoutKeys,
        hasUsageHistory: true,
      }),
    ).toBe("dashboard");
  });
});
