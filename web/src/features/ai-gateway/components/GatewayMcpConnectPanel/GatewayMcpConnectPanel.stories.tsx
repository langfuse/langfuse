import { fn } from "storybook/test";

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

export const PerUserCredentialNeeded = meta.story({
  args: {
    serverName: "linear",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/linear",
    userCredential: {
      mode: "api_key",
      hasCredential: false,
      displaySecretKey: null,
      isSaving: false,
      isDeleting: false,
      errorMessage: null,
      onSave: fn(),
      onDelete: fn(),
    },
  },
});

export const PerUserCredentialConfigured = meta.story({
  args: {
    serverName: "linear",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/linear",
    userCredential: {
      mode: "api_key",
      hasCredential: true,
      displaySecretKey: "··sdas",
      isSaving: false,
      isDeleting: false,
      errorMessage: null,
      onSave: fn(),
      onDelete: fn(),
    },
  },
});

export const PerUserCredentialError = meta.story({
  args: {
    serverName: "linear",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/linear",
    userCredential: {
      mode: "api_key",
      hasCredential: false,
      displaySecretKey: null,
      isSaving: false,
      isDeleting: false,
      errorMessage: "Could not save API key. Try again.",
      onSave: fn(),
      onDelete: fn(),
    },
  },
});

export const PerUserOAuthConnected = meta.story({
  args: {
    serverName: "github",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/github",
    userCredential: {
      mode: "oauth",
      hasCredential: true,
      expiresAt: new Date("2026-12-15T18:00:00Z"),
      authorizeHref:
        "/api/ai-gateway/mcp/oauth/authorize?orgId=org-1&serverId=srv-1&tab=connect",
      isDeleting: false,
      errorMessage: null,
      successMessage: "Connected via OAuth.",
      onDelete: fn(),
    },
  },
});

export const SharedOAuthNotConnected = meta.story({
  args: {
    serverName: "slack-shared",
    endpointUrl: "https://gateway.cloud.langfuse.com/mcp/slack-shared",
    sharedOAuthNotice: {
      settingsHref: "/organization/org-1/ai-gateway/mcp/srv-2?tab=settings",
    },
  },
});
