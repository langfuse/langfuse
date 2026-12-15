import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayMcpServerSettingsForm } from "./GatewayMcpServerSettingsForm";

const BASE_OAUTH_FORM_FIELDS = {
  oauthRegistrationMode: "automatic" as const,
  oauthTokenUrl: "",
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

export const EditableOAuthPreRegistered = meta.story({
  args: {
    initialValues: {
      name: "github",
      url: "https://api.githubcopilot.com/mcp/",
      authType: "OAUTH_USER",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      oauthRegistrationMode: "static",
      oauthTokenUrl: "",
      oauthClientId: "Iv1.1234567890abcdef",
      oauthClientSecret: "",
      oauthScopes: "repo read:user",
      disabledCapabilities: [],
    },
    existingServer: {
      url: "https://api.githubcopilot.com/mcp/",
      authType: "OAUTH_USER",
      hasSharedCredential: false,
      oauthConfig: {
        registrationMode: "static",
        clientId: "Iv1.1234567890abcdef",
        hasClientSecret: true,
        scopes: "repo read:user",
        tokenUrlOverride: null,
      },
    },
  },
});

export const EditableSharedOAuthM2M = meta.story({
  args: {
    initialValues: {
      name: "internal-mcp",
      url: "https://mcp.internal.example.com/mcp",
      authType: "OAUTH_CLIENT_CREDENTIALS",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      oauthRegistrationMode: "static",
      oauthTokenUrl: "",
      oauthClientId: "m2m-client-id",
      oauthClientSecret: "",
      oauthScopes: "mcp:read",
      disabledCapabilities: [],
    },
    existingServer: {
      url: "https://mcp.internal.example.com/mcp",
      authType: "OAUTH_CLIENT_CREDENTIALS",
      hasSharedCredential: true,
      oauthConfig: {
        registrationMode: "static",
        clientId: "m2m-client-id",
        hasClientSecret: true,
        scopes: "mcp:read",
        tokenUrlOverride: null,
      },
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
