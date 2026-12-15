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

export const Editable = meta.story({
  args: {
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: [],
    },
    existingServer: {
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      hasSharedCredential: false,
    },
  },
});

export const EditableSharedApiKey = meta.story({
  args: {
    initialValues: {
      name: "internal-docs",
      url: "https://docs-mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: ["PROMPTS", "RESOURCES"],
    },
    existingServer: {
      url: "https://docs-mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      hasSharedCredential: true,
    },
  },
});

export const EditablePerUserCustomHeader = meta.story({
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
    existingServer: {
      url: "https://mcp.linear.app/mcp",
      authType: "API_KEY_USER",
      hasSharedCredential: false,
    },
  },
});

export const ReadOnlyMember = meta.story({
  args: {
    readOnly: true,
    onRequestDelete: undefined,
    initialValues: {
      name: "internal-docs",
      url: "https://docs-mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      disabledCapabilities: ["RESOURCES"],
    },
    existingServer: {
      url: "https://docs-mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      hasSharedCredential: true,
    },
  },
});

export const SavedState = meta.story({
  args: {
    savedNotice: true,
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

export const WithSaveError = meta.story({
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
