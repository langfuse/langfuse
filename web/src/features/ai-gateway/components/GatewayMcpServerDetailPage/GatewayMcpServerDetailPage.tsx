import { ArrowUpRight } from "@langfuse/icons";
import { useRouter } from "next/router";
import { type ReactNode, useEffect, useState } from "react";

import Page from "@/src/components/layouts/Page";
import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { GatewayMcpConnectPanel } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GatewayMcpServerSettingsForm } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpServerSettingsForm/GatewayMcpServerSettingsForm";
import { ConnectedGatewayMcpServerToolsTab } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpServerToolsTab/ConnectedGatewayMcpServerToolsTab";
import { ConnectedGatewayMcpUserCredentialsTab } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpUserCredentialsTab/ConnectedGatewayMcpUserCredentialsTab";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { getGatewayMcpOAuthErrorMessage } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { formatDeleteGatewayMcpServerText } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import {
  GATEWAY_MCP_DETAIL_TABS,
  type GatewayMcpDetailTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpOAuthAuthorizeUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpOAuthAuthorizeUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useGatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
  GatewayMcpOAuthRegistrationMode,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export function GatewayMcpServerDetailPage() {
  const router = useRouter();
  const organization = useQueryOrganization();
  const organizationId = organization?.id;
  const serverId =
    typeof router.query.serverId === "string"
      ? router.query.serverId
      : undefined;
  const requestedTab = toDetailTab(router.query.tab);
  const [savedNotice, setSavedNotice] = useState(false);

  const access = useGatewaySettingsAccess(organizationId);
  const invalidateMcpServers = useInvalidateGatewayMcpServers(
    organizationId ?? "",
  );

  const shouldRedirectAway = organizationId !== undefined && !access.showMcp;
  const canConnect = access.showApiKeys;

  const updateMutation = api.aiGateway.mcp.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const deleteMutation = api.aiGateway.mcp.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const isServerQueryEnabled =
    organizationId !== undefined &&
    serverId !== undefined &&
    access.showMcp &&
    !access.showNotDeployedNotice &&
    !deleteMutation.isSuccess &&
    (access.canManageGateway || access.isIngestionConfigured !== false);

  const serverQuery = api.aiGateway.mcp.getById.useQuery(
    {
      orgId: organizationId ?? "",
      id: serverId ?? "",
    },
    {
      enabled: isServerQueryEnabled,
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const serverAuthType = serverQuery.data?.server.authType;
  const isUserScopedServer =
    serverAuthType === "API_KEY_USER" || serverAuthType === "OAUTH_USER";
  const requiresUserAuth =
    isUserScopedServer && !serverQuery.data?.server.hasUserCredential;
  const canManageCredentials = access.canManageGateway && isUserScopedServer;
  const shouldRedirectOffConnectTab =
    !shouldRedirectAway &&
    organizationId !== undefined &&
    serverId !== undefined &&
    requestedTab === GATEWAY_MCP_DETAIL_TABS.connect &&
    !canConnect;
  const shouldRedirectOffCredentialsTab =
    !shouldRedirectAway &&
    organizationId !== undefined &&
    serverId !== undefined &&
    requestedTab === GATEWAY_MCP_DETAIL_TABS.credentials &&
    (!access.canManageGateway ||
      (serverQuery.data !== undefined && !canManageCredentials));
  const shouldRedirectToTools =
    shouldRedirectOffConnectTab || shouldRedirectOffCredentialsTab;
  const activeTab = shouldRedirectToTools
    ? GATEWAY_MCP_DETAIL_TABS.tools
    : requestedTab;

  useEffect(() => {
    if (shouldRedirectAway && organizationId) {
      router.replace(buildGatewayPagePath(organizationId));
    } else if (shouldRedirectToTools && organizationId && serverId) {
      router.replace(buildGatewayMcpServerPath(organizationId, serverId));
    }
  }, [
    shouldRedirectAway,
    shouldRedirectToTools,
    organizationId,
    serverId,
    router,
  ]);

  const toolsQuery = api.aiGateway.mcp.listTools.useQuery(
    {
      orgId: organizationId ?? "",
      id: serverId ?? "",
    },
    {
      enabled:
        isServerQueryEnabled &&
        Boolean(serverQuery.data) &&
        !requiresUserAuth &&
        activeTab === GATEWAY_MCP_DETAIL_TABS.tools,
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const oauthStatusNotice = parseOAuthCallbackNotice(
    router.query.oauth_status,
    router.query.oauth_error,
  );

  const clearOAuthQueryParams = (tab: GatewayMcpDetailTab) => {
    if (
      !organizationId ||
      !serverId ||
      (router.query.oauth_status === undefined &&
        router.query.oauth_error === undefined)
    ) {
      return;
    }
    router
      .replace(
        buildGatewayMcpServerPath(organizationId, serverId, { tab }),
        undefined,
        { shallow: true },
      )
      .catch(() => {});
  };

  const userCredentialControl = useGatewayMcpUserCredentialControl({
    organizationId: organizationId ?? "",
    server: serverQuery.data?.server ?? null,
    oauthStatusNotice:
      activeTab === GATEWAY_MCP_DETAIL_TABS.connect ? oauthStatusNotice : null,
    onAfterDelete: () => clearOAuthQueryParams(GATEWAY_MCP_DETAIL_TABS.connect),
  });

  if (
    !organizationId ||
    !serverId ||
    shouldRedirectAway ||
    access.isSetupStatusPending ||
    deleteMutation.isSuccess
  ) {
    return (
      <Page withPadding headerProps={{ title: "MCP Gateway" }}>
        <ServerDetailSkeleton />
      </Page>
    );
  }

  const listHref = buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.mcp);

  if (!access.canManageGateway && access.isIngestionConfigured === false) {
    return (
      <Page
        withPadding
        headerProps={{ title: "MCP Gateway", hideTitleRow: true }}
      >
        <ConnectedGatewayNotSetUpNotice />
      </Page>
    );
  }

  if (serverQuery.isPending) {
    return (
      <Page
        withPadding
        headerProps={{
          title: "MCP server",
          breadcrumb: [{ name: "MCP Gateway", href: listHref }],
        }}
      >
        <ServerDetailSkeleton />
      </Page>
    );
  }

  if (serverQuery.isError || !serverQuery.data) {
    return (
      <Page
        withPadding
        headerProps={{
          title: "MCP server not found",
          breadcrumb: [{ name: "MCP Gateway", href: listHref }],
        }}
      >
        <div className="flex max-w-xl flex-col gap-4">
          <Banner variant="error" title="Could not load MCP server">
            {serverQuery.error?.message ??
              "This MCP server does not exist or has been deleted."}
          </Banner>
          <div>
            <Button
              variant="outline"
              text="Back to MCP Gateway"
              href={listHref}
            />
          </div>
        </div>
      </Page>
    );
  }

  const { server, gatewayBaseUrl, oauthCallbackUrl } = serverQuery.data;
  const tabsProps = buildDetailTabs(
    organizationId,
    server.id,
    activeTab,
    canConnect,
    canManageCredentials,
  );
  const canRefreshTools = isUserScopedServer
    ? canConnect && server.hasUserCredential
    : access.canManageGateway;
  const requiredAuthMode = getRequiredAuthMode(
    server.authType,
    server.hasUserCredential,
  );
  const headerAuthAction =
    requiredAuthMode !== null &&
    canConnect &&
    activeTab !== GATEWAY_MCP_DETAIL_TABS.connect
      ? renderHeaderAuthAction({
          organizationId,
          serverId: server.id,
          requiredAuthMode,
        })
      : null;

  const handleSaveSettings = async (values: GatewayMcpServerFormValues) => {
    setSavedNotice(false);
    const trimmedName = values.name.trim();
    const trimmedUrl = values.url.trim();
    const trimmedHeaderName = values.authHeaderName.trim();
    const trimmedHeaderPrefix = values.authHeaderPrefix.trim() || null;
    const trimmedHeaderValue = values.authHeaderValue.trim();
    const trimmedOAuthTokenUrl = values.oauthTokenUrl.trim() || null;
    const trimmedOAuthClientId = values.oauthClientId.trim();
    const trimmedOAuthClientSecret = values.oauthClientSecret.trim();
    const trimmedOAuthScopes = values.oauthScopes.trim() || null;

    const patch: {
      name?: string;
      url?: string;
      authType?: GatewayMcpAuthType;
      authHeaderName?: string | null;
      authHeaderPrefix?: string | null;
      authHeaderValue?: string;
      oauthRegistrationMode?: GatewayMcpOAuthRegistrationMode;
      oauthTokenUrl?: string | null;
      oauthClientId?: string | null;
      oauthClientSecret?: string;
      oauthScopes?: string | null;
      disabledCapabilities?: GatewayMcpCapability[];
    } = {};

    if (trimmedName !== server.name) patch.name = trimmedName;
    if (trimmedUrl !== server.url) patch.url = trimmedUrl;
    if (values.authType !== server.authType) patch.authType = values.authType;

    if (
      values.authType === "API_KEY_SHARED" ||
      values.authType === "API_KEY_USER"
    ) {
      if (trimmedHeaderName !== (server.authHeaderName ?? "")) {
        patch.authHeaderName = trimmedHeaderName;
      }
      if (trimmedHeaderPrefix !== (server.authHeaderPrefix ?? null)) {
        patch.authHeaderPrefix = trimmedHeaderPrefix;
      }
    }

    if (values.authType === "API_KEY_SHARED" && trimmedHeaderValue.length > 0) {
      patch.authHeaderValue = trimmedHeaderValue;
    }

    if (values.authType === "OAUTH_USER") {
      const existingMode = server.oauthConfig?.registrationMode ?? "automatic";
      if (
        values.authType !== server.authType ||
        values.oauthRegistrationMode !== existingMode
      ) {
        patch.oauthRegistrationMode = values.oauthRegistrationMode;
      }
      if (values.oauthRegistrationMode === "static") {
        if (trimmedOAuthClientId !== (server.oauthConfig?.clientId ?? "")) {
          patch.oauthClientId = trimmedOAuthClientId;
        }
        if (trimmedOAuthClientSecret.length > 0) {
          patch.oauthClientSecret = trimmedOAuthClientSecret;
        }
      }
      if (trimmedOAuthScopes !== (server.oauthConfig?.scopes ?? null)) {
        patch.oauthScopes = trimmedOAuthScopes;
      }
    }

    if (values.authType === "OAUTH_CLIENT_CREDENTIALS") {
      if (
        values.authType !== server.authType ||
        trimmedOAuthClientId !== (server.oauthConfig?.clientId ?? "")
      ) {
        patch.oauthClientId = trimmedOAuthClientId;
      }
      if (trimmedOAuthClientSecret.length > 0) {
        patch.oauthClientSecret = trimmedOAuthClientSecret;
      }
      if (
        trimmedOAuthTokenUrl !== (server.oauthConfig?.tokenUrlOverride ?? null)
      ) {
        patch.oauthTokenUrl = trimmedOAuthTokenUrl;
      }
      if (trimmedOAuthScopes !== (server.oauthConfig?.scopes ?? null)) {
        patch.oauthScopes = trimmedOAuthScopes;
      }
    }

    if (
      !haveSameCapabilities(
        values.disabledCapabilities,
        server.disabledCapabilities,
      )
    ) {
      patch.disabledCapabilities = values.disabledCapabilities;
    }

    if (Object.keys(patch).length === 0) return;

    try {
      await updateMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
        ...patch,
      });
      await invalidateMcpServers({ updatedServerId: server.id });
      setSavedNotice(true);
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
    }
  };

  const handleConfirmDelete = async () => {
    try {
      await deleteMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
      });
      await invalidateMcpServers({ deletedServerId: server.id });
      await router.push(listHref);
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
      throw error;
    }
  };

  const handleDismissDelete = () => {
    if (deleteMutation.status !== "idle") deleteMutation.reset();
  };

  return (
    <Page
      headerProps={{
        title: server.name,
        className: "ph-no-capture",
        breadcrumb: [
          { name: "MCP Gateway", href: listHref },
          { name: server.name },
        ],
        actionButtonsRight: headerAuthAction,
        tabsProps,
      }}
    >
      {activeTab === GATEWAY_MCP_DETAIL_TABS.tools ? (
        <ConnectedGatewayMcpServerToolsTab
          organizationId={organizationId}
          serverId={server.id}
          isLoading={
            !requiresUserAuth &&
            (toolsQuery.isPending ||
              (toolsQuery.isFetching && !toolsQuery.data))
          }
          data={requiresUserAuth ? undefined : toolsQuery.data}
          queryError={
            !requiresUserAuth && toolsQuery.isError
              ? (toolsQuery.error?.message ?? "Could not load tools.")
              : null
          }
          isToolsCapabilityDisabled={server.disabledCapabilities.includes(
            "TOOLS",
          )}
          canManage={canRefreshTools}
          requiredAuthMode={requiredAuthMode}
        />
      ) : null}

      {activeTab === GATEWAY_MCP_DETAIL_TABS.connect ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="max-w-3xl">
            <GatewayMcpConnectPanel
              serverName={server.name}
              endpointUrl={buildGatewayMcpEndpointUrl(
                gatewayBaseUrl,
                server.name,
              )}
              manageApiKeysHref={buildGatewayPagePath(
                organizationId,
                GATEWAY_PAGE_SLUGS.apiKeys,
              )}
              userCredential={userCredentialControl}
            />
          </div>
        </div>
      ) : null}

      {activeTab === GATEWAY_MCP_DETAIL_TABS.credentials &&
      canManageCredentials ? (
        <ConnectedGatewayMcpUserCredentialsTab
          organizationId={organizationId}
          serverId={server.id}
          isOAuth={server.authType === "OAUTH_USER"}
        />
      ) : null}

      {activeTab === GATEWAY_MCP_DETAIL_TABS.settings ? (
        <ConfirmationDialogController
          title={`Delete ${server.name}`}
          text={formatDeleteGatewayMcpServerText(server.name)}
          confirmLabel="Delete server"
          variant="destructive"
          noCapture
          loading={deleteMutation.isPending}
          error={
            deleteMutation.isError
              ? (deleteMutation.error?.message ?? "Could not delete server.")
              : undefined
          }
          onConfirm={handleConfirmDelete}
          onAfterDismiss={handleDismissDelete}
        >
          {({ openDialog }) => (
            <GatewayMcpServerSettingsForm
              key={`${server.id}-${server.updatedAt.getTime()}`}
              gatewayBaseUrl={gatewayBaseUrl}
              oauthCallbackUrl={oauthCallbackUrl}
              initialValues={{
                name: server.name,
                url: server.url,
                authType: server.authType,
                authHeaderName:
                  server.authHeaderName ?? GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
                authHeaderPrefix:
                  server.authType === "NONE" ||
                  server.authType === "OAUTH_USER" ||
                  server.authType === "OAUTH_CLIENT_CREDENTIALS"
                    ? GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX
                    : (server.authHeaderPrefix ?? ""),
                authHeaderValue: "",
                oauthRegistrationMode:
                  server.oauthConfig?.registrationMode ?? "automatic",
                oauthTokenUrl: server.oauthConfig?.tokenUrlOverride ?? "",
                oauthClientId: server.oauthConfig?.clientId ?? "",
                oauthClientSecret: "",
                oauthScopes: server.oauthConfig?.scopes ?? "",
                disabledCapabilities: server.disabledCapabilities,
              }}
              existingServer={{
                url: server.url,
                authType: server.authType,
                hasSharedCredential: server.hasSharedCredential,
                oauthConfig: server.oauthConfig,
              }}
              readOnly={!access.canManageGateway}
              isSubmitting={updateMutation.isPending}
              errorMessage={
                updateMutation.isError
                  ? (updateMutation.error?.message ?? "Could not save changes.")
                  : null
              }
              savedNotice={savedNotice}
              onSubmit={handleSaveSettings}
              onRequestDelete={access.canManageGateway ? openDialog : undefined}
            />
          )}
        </ConfirmationDialogController>
      ) : null}
    </Page>
  );
}

function getRequiredAuthMode(
  authType: GatewayMcpAuthType,
  hasUserCredential: boolean,
): "oauth" | "api_key" | null {
  if (hasUserCredential) return null;
  if (authType === "OAUTH_USER") return "oauth";
  if (authType === "API_KEY_USER") return "api_key";
  return null;
}

function renderHeaderAuthAction({
  organizationId,
  serverId,
  requiredAuthMode,
}: {
  organizationId: string;
  serverId: string;
  requiredAuthMode: "oauth" | "api_key";
}): ReactNode {
  if (requiredAuthMode === "oauth") {
    return (
      <Button
        icon={ArrowUpRight}
        text="Sign in with OAuth"
        href={buildGatewayMcpOAuthAuthorizeUrl({
          organizationId,
          serverId,
          tab: GATEWAY_MCP_DETAIL_TABS.connect,
        })}
      />
    );
  }
  return (
    <Button
      text="Authenticate"
      href={buildGatewayMcpServerPath(organizationId, serverId, {
        tab: GATEWAY_MCP_DETAIL_TABS.connect,
      })}
    />
  );
}

function ServerDetailSkeleton() {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="bg-skeleton h-16 rounded-lg" />
      <div className="bg-skeleton h-64 rounded-lg" />
    </div>
  );
}

function parseOAuthCallbackNotice(
  statusParam: string | string[] | undefined,
  errorParam: string | string[] | undefined,
): { type: "success" | "error"; message: string } | null {
  if (statusParam === "connected") {
    return { type: "success", message: "Connected via OAuth." };
  }
  if (statusParam === "error") {
    const errorCode = typeof errorParam === "string" ? errorParam : undefined;
    return {
      type: "error",
      message: getGatewayMcpOAuthErrorMessage(errorCode),
    };
  }
  return null;
}

function toDetailTab(tab: string | string[] | undefined): GatewayMcpDetailTab {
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

function buildDetailTabs(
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
