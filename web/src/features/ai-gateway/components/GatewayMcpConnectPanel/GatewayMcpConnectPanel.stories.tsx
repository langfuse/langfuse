import preview from "@/.storybook/preview";
import { GatewayMcpConnectPanel } from "./GatewayMcpConnectPanel";

const meta = preview.meta({
  component: GatewayMcpConnectPanel,
  args: {
    serverName: "context7",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/context7",
    manageApiKeysHref: "/organization/org-1/ai-gateway/api-keys",
  },
});

export const Default = meta.story({});
