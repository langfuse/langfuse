import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GATEWAY_FIRST_REQUEST_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GatewayAnalyticsLlmEmptyState } from "./GatewayAnalyticsLlmEmptyState";

const meta = preview.meta({
  component: GatewayAnalyticsLlmEmptyState,
  parameters: { layout: "padded" },
});

export const NoConnectionsAdmin = meta.story({
  args: {
    variant: "noConnections",
    onAddConnection: fn(),
    docsHref: GATEWAY_FIRST_REQUEST_DOCS_URL,
  },
});

export const NoConnectionsMember = meta.story({
  args: {
    variant: "noConnectionsReadOnly",
    docsHref: GATEWAY_FIRST_REQUEST_DOCS_URL,
  },
});

export const NoKeys = meta.story({
  args: {
    variant: "noKeys",
    onCreateKey: fn(),
    docsHref: GATEWAY_FIRST_REQUEST_DOCS_URL,
  },
});
