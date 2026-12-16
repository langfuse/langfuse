import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { GatewayMcpServerFormDialog } from "./GatewayMcpServerFormDialog";

const BASE_OAUTH_FORM_FIELDS = {
  oauthRegistrationMode: "automatic" as const,
  oauthTokenUrl: "",
  oauthClientId: "",
  oauthClientSecret: "",
  oauthScopes: "",
};

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: GatewayMcpServerFormDialog,
  args: {
    gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
    oauthCallbackUrl:
      "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/callback",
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});

export const PerUserOAuthPreRegistered = meta.story({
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
      oauthClientSecret: "secret-example",
      oauthScopes: "repo read:user",
      disabledCapabilities: [],
    },
  },
});

export const SharedOAuthClientCredentials = meta.story({
  args: {
    initialValues: {
      name: "internal-mcp",
      url: "https://mcp.internal.example.com/mcp",
      authType: "OAUTH_CLIENT_CREDENTIALS",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      oauthRegistrationMode: "static",
      oauthTokenUrl: "https://auth.internal.example.com/oauth/token",
      oauthClientId: "m2m-client-id",
      oauthClientSecret: "m2m-secret-example",
      oauthScopes: "mcp:read",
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
      ...BASE_OAUTH_FORM_FIELDS,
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
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});
