import preview from "@/.storybook/preview";

import { GatewayAnalyticsSectionHeader } from "./GatewayAnalyticsSectionHeader";

const meta = preview.meta({
  component: GatewayAnalyticsSectionHeader,
});

export const Default = meta.story({
  args: {
    title: "LLM usage",
    description:
      "Spend, request volume, and token consumption across model connections.",
  },
});

export const WithAction = meta.story({
  args: {
    title: "MCP execution",
    description:
      "Tool calls, prompt gets, and resource reads routed through MCP Gateway.",
    action: {
      text: "MCP Gateway",
      href: "/organization/org-1/settings/ai-gateway/mcp",
    },
  },
});
