import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayMcpServerSettingsForm } from "./GatewayMcpServerSettingsForm";

const meta = preview.meta({
  component: GatewayMcpServerSettingsForm,
  args: {
    gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
    readOnly: false,
    isSubmitting: false,
    errorMessage: null,
    savedNotice: false,
    onSubmit: fn(),
    onRequestDelete: fn(),
  },
});

export const EditableEnabled = meta.story({
  args: {
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      status: "ENABLED",
      disabledCapabilities: [],
    },
  },
});

export const EditableDisabledWithRestrictedCapabilities = meta.story({
  args: {
    initialValues: {
      name: "internal-docs",
      url: "https://docs-mcp.internal.example.com/mcp",
      status: "DISABLED",
      disabledCapabilities: ["PROMPTS", "ELICITATION"],
    },
  },
});

export const ReadOnlyMember = meta.story({
  args: {
    readOnly: true,
    onRequestDelete: undefined,
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      status: "ENABLED",
      disabledCapabilities: ["ELICITATION"],
    },
  },
});

export const SavedState = meta.story({
  args: {
    savedNotice: true,
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      status: "ENABLED",
      disabledCapabilities: [],
    },
  },
});

export const WithSaveError = meta.story({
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
