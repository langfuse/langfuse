import preview from "@/.storybook/preview";
import { GatewayMcpVirtualServersEmptyState } from "./GatewayMcpVirtualServersEmptyState";

const meta = preview.meta({
  component: GatewayMcpVirtualServersEmptyState,
  parameters: { layout: "padded" },
});

export const Admin = meta.story({
  args: {
    mode: "manage",
    createHref: "/organization/org-1/ai-gateway/mcp/virtual/new",
  },
});

export const ReadOnly = meta.story({
  args: {
    mode: "readOnly",
  },
});
