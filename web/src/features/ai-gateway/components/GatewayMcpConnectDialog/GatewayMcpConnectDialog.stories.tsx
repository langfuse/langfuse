import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { GatewayMcpConnectDialog } from "./GatewayMcpConnectDialog";

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: GatewayMcpConnectDialog,
  args: {
    serverName: "context7",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/context7",
    manageApiKeysHref: "/organization/org-1/ai-gateway/api-keys",
    canCreateKey: true,
    createdKey: null,
    isCreatingKey: false,
    createKeyError: null,
    onCreateKey: fn(),
  },
});

export const Default = meta.story({});

export const WithCreatedKey = meta.story({
  args: {
    createdKey: {
      name: "claude-code-context7",
      secretKey: "sk-lf-gw-1234567890abcdef1234567890abcdef",
    },
  },
});
