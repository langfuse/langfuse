import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { GatewayMcpServerFormDialog } from "./GatewayMcpServerFormDialog";

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: GatewayMcpServerFormDialog,
  args: {
    gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
    isSubmitting: false,
    errorMessage: null,
    onSubmit: fn(),
  },
});

export const Empty = meta.story({
  args: {
    initialValues: {
      name: "",
      url: "",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: [],
    },
  },
});

export const Filled = meta.story({
  args: {
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: ["PROMPTS"],
    },
  },
});

export const SharedBearerApiKey = meta.story({
  args: {
    initialValues: {
      name: "internal-search",
      url: "https://mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "sk-example-token",
      disabledCapabilities: [],
    },
  },
});

export const PerUserCustomHeaderApiKey = meta.story({
  args: {
    initialValues: {
      name: "linear",
      url: "https://mcp.linear.app/mcp",
      authType: "API_KEY_USER",
      authHeaderName: "X-API-Key",
      authHeaderPrefix: "",
      authHeaderValue: "",
      disabledCapabilities: [],
    },
  },
});

export const WithError = meta.story({
  args: {
    errorMessage: "An MCP server with this name already exists.",
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: [],
    },
  },
});

export const Submitting = meta.story({
  args: {
    isSubmitting: true,
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: [],
    },
  },
});
