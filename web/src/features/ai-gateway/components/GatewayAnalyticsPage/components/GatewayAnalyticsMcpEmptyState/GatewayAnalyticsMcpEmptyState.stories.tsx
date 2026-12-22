import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GATEWAY_MCP_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GatewayAnalyticsMcpEmptyState } from "./GatewayAnalyticsMcpEmptyState";

const meta = preview.meta({
  component: GatewayAnalyticsMcpEmptyState,
  parameters: { layout: "padded" },
});

export const NoMcpServersAdmin = meta.story({
  args: {
    variant: "noMcpServers",
    canManageGateway: true,
    mcpGatewayHref: "/organization/org-1/ai-gateway/mcp",
    docsHref: GATEWAY_MCP_DOCS_URL,
  },
});

export const NoMcpServersMember = meta.story({
  args: {
    variant: "noMcpServers",
    canManageGateway: false,
    mcpGatewayHref: "/organization/org-1/ai-gateway/mcp",
    docsHref: GATEWAY_MCP_DOCS_URL,
  },
});

export const NoKeys = meta.story({
  args: {
    variant: "noKeys",
    gatewayKeysHref: "/organization/org-1/ai-gateway/api-keys",
    docsHref: GATEWAY_MCP_DOCS_URL,
  },
});

export const CreateFirstKey = meta.story({
  args: {
    variant: "createFirstKey",
    onCreateKey: fn(),
    docsHref: GATEWAY_MCP_DOCS_URL,
  },
});
