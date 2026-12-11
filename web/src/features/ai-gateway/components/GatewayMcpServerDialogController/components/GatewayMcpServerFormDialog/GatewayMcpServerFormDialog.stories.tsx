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
      status: "ENABLED",
      disabledCapabilities: [],
    },
  },
});

export const Filled = meta.story({
  args: {
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      status: "ENABLED",
      disabledCapabilities: ["ELICITATION"],
    },
  },
});

export const WithError = meta.story({
  args: {
    errorMessage: "An MCP server with this name already exists.",
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      status: "ENABLED",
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
      status: "ENABLED",
      disabledCapabilities: [],
    },
  },
});
