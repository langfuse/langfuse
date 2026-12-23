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
  },
});

export const Default = meta.story({});
