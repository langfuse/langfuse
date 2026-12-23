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
    onAddServer: fn(),
    docsHref: GATEWAY_MCP_DOCS_URL,
  },
});

export const NoMcpServersMember = meta.story({
  args: {
    variant: "noMcpServersReadOnly",
    mcpGatewayHref: "/organization/org-1/ai-gateway/mcp",
    docsHref: GATEWAY_MCP_DOCS_URL,
  },
});

export const NoKeys = meta.story({
  args: {
    variant: "noKeys",
    onCreateKey: fn(),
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
