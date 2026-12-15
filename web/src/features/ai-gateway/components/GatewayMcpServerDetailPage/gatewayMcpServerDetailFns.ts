import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import {
  GATEWAY_MCP_DETAIL_TABS,
  type GatewayMcpDetailTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import {
  type GatewayMcpServerFormValues,
  toGatewayMcpAuthInput,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
  GatewayMcpServerAuthInput,
  GatewayMcpServerRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function buildServerUpdatePatch(
  values: GatewayMcpServerFormValues,
  server: GatewayMcpServerRow,
) {
  const patch: {
    auth?: GatewayMcpServerAuthInput;
    disabledCapabilities?: GatewayMcpCapability[];
  } = {};

  if (hasAuthChanged(values, server)) {
    patch.auth = toGatewayMcpAuthInput(values);
  }
  if (
    !haveSameCapabilities(
      values.disabledCapabilities,
      server.disabledCapabilities,
    )
  ) {
    patch.disabledCapabilities = values.disabledCapabilities;
  }
  return patch;
}

function hasAuthChanged(
  values: GatewayMcpServerFormValues,
  server: GatewayMcpServerRow,
): boolean {
  if (values.authType !== server.authType) return true;
  if (
    values.authType === "API_KEY_SHARED" ||
    values.authType === "API_KEY_USER"
  ) {
    return (
      values.authHeaderName.trim() !== (server.authHeaderName ?? "") ||
      (values.authHeaderPrefix.trim() || null) !==
        (server.authHeaderPrefix ?? null) ||
      (values.authType === "API_KEY_SHARED" &&
        values.authHeaderValue.trim().length > 0)
    );
  }
  if (values.authType === "OAUTH_USER") {
    return (
      values.oauthRegistrationMode !==
        (server.oauthConfig?.registrationMode ?? "automatic") ||
      (values.oauthRegistrationMode === "static" &&
        (values.oauthClientId.trim() !== (server.oauthConfig?.clientId ?? "") ||
          values.oauthClientSecret.trim().length > 0)) ||
      (values.oauthScopes.trim() || null) !==
        (server.oauthConfig?.scopes ?? null)
    );
  }
  if (values.authType === "OAUTH_CLIENT_CREDENTIALS") {
    return (
      values.oauthClientId.trim() !== (server.oauthConfig?.clientId ?? "") ||
      values.oauthClientSecret.trim().length > 0 ||
      (values.oauthTokenUrl.trim() || null) !==
        (server.oauthConfig?.tokenUrlOverride ?? null) ||
      (values.oauthScopes.trim() || null) !==
        (server.oauthConfig?.scopes ?? null)
    );
  }
  return false;
}

export function getRequiredAuthMode(
  authType: GatewayMcpAuthType,
  hasUserCredential: boolean,
): "oauth" | "api_key" | null {
  if (hasUserCredential) return null;
  if (authType === "OAUTH_USER") return "oauth";
  if (authType === "API_KEY_USER") return "api_key";
  return null;
}

export function toDetailTab(
  tab: string | string[] | undefined,
): GatewayMcpDetailTab {
  if (tab === GATEWAY_MCP_DETAIL_TABS.connect) {
    return GATEWAY_MCP_DETAIL_TABS.connect;
  }
  if (tab === GATEWAY_MCP_DETAIL_TABS.credentials) {
    return GATEWAY_MCP_DETAIL_TABS.credentials;
  }
  if (tab === GATEWAY_MCP_DETAIL_TABS.settings) {
    return GATEWAY_MCP_DETAIL_TABS.settings;
  }
  return GATEWAY_MCP_DETAIL_TABS.tools;
}

function haveSameCapabilities(
  left: readonly GatewayMcpCapability[],
  right: readonly GatewayMcpCapability[],
) {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((capability) => rightSet.has(capability));
}

export function buildDetailTabs(
  organizationId: string,
  serverId: string,
  activeTab: GatewayMcpDetailTab,
  canConnect: boolean,
  canManageCredentials: boolean,
): PageTabsProps {
  const href = buildGatewayMcpServerPath(organizationId, serverId);
  return {
    activeTab,
    tabs: [
      {
        value: GATEWAY_MCP_DETAIL_TABS.tools,
        label: "Tools",
        href,
      },
      ...(canConnect
        ? [
            {
              value: GATEWAY_MCP_DETAIL_TABS.connect,
              label: "Connect",
              href,
              querySelector: () => ({ tab: GATEWAY_MCP_DETAIL_TABS.connect }),
            },
          ]
        : []),
      ...(canManageCredentials
        ? [
            {
              value: GATEWAY_MCP_DETAIL_TABS.credentials,
              label: "User credentials",
              href,
              querySelector: () => ({
                tab: GATEWAY_MCP_DETAIL_TABS.credentials,
              }),
            },
          ]
        : []),
      {
        value: GATEWAY_MCP_DETAIL_TABS.settings,
        label: "Settings",
        href,
        querySelector: () => ({ tab: GATEWAY_MCP_DETAIL_TABS.settings }),
      },
    ],
  };
}
