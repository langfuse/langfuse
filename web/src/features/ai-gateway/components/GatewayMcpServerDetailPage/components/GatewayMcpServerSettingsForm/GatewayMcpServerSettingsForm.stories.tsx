import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayMcpServerSettingsForm } from "./GatewayMcpServerSettingsForm";

const BASE_OAUTH_FORM_FIELDS = {
  oauthRegistrationMode: "automatic" as const,
  oauthClientId: "",
  oauthClientSecret: "",
  oauthScopes: "",
};

const meta = preview.meta({
  component: GatewayMcpServerSettingsForm,
  args: {
    gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
    oauthCallbackUrl:
      "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/callback",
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
    existingServer: {
      url: "https://mcp.linear.app/mcp",
      authType: "API_KEY_USER",
      hasSharedCredential: false,
    },
  },
});

export const EditableSharedOAuthConnected = meta.story({
  args: {
    initialValues: {
      name: "slack-shared",
      url: "https://mcp.slack.com/mcp",
      authType: "OAUTH_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      oauthRegistrationMode: "static",
      oauthClientId: "slack-client-123",
      oauthClientSecret: "",
      oauthScopes: "channels:read",
      disabledCapabilities: [],
    },
    existingServer: {
      url: "https://mcp.slack.com/mcp",
      authType: "OAUTH_SHARED",
      hasSharedCredential: true,
      oauthConfig: {
        registrationMode: "static",
        clientId: "slack-client-123",
        hasClientSecret: true,
        scopes: "channels:read",
        connectedAt: "2026-12-14T12:00:00.000Z",
        tokenExpiresAt: "2026-12-15T12:00:00.000Z",
        grantedScopes: "channels:read",
      },
    },
    sharedOAuthConnection: {
      isConnected: true,
      tokenExpiresAt: "2026-12-15T12:00:00.000Z",
      authorizeHref:
        "/api/ai-gateway/mcp/oauth/authorize?orgId=org-1&serverId=srv-2&tab=settings",
      isDisconnecting: false,
      statusNotice: { type: "success", message: "Connected via OAuth." },
      onDisconnect: fn(),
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});
