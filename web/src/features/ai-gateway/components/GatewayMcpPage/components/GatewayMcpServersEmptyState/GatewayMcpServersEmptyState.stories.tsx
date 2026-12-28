import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayMcpServersEmptyState } from "./GatewayMcpServersEmptyState";

const meta = preview.meta({
  component: GatewayMcpServersEmptyState,
  parameters: { layout: "padded" },
});

export const Admin = meta.story({
  args: {
    mode: "manage",
    onAddServer: fn(),
    onSelectTemplate: fn(),
  },
});

export const ReadOnly = meta.story({
  args: {
    mode: "readOnly",
  },
});
