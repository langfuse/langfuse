import { ArrowUpRight, Trash2 } from "@langfuse/icons";
import { useRouter } from "next/router";
import { type ReactNode, useEffect, useState } from "react";

import Page from "@/src/components/layouts/Page";
import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayMcpConnectPanel } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GatewayMcpServerSettingsForm } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpServerSettingsForm/GatewayMcpServerSettingsForm";
import { ConnectedGatewayMcpServerToolsTab } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpServerToolsTab/ConnectedGatewayMcpServerToolsTab";
import { ConnectedGatewayMcpUserCredentialsTab } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpUserCredentialsTab/ConnectedGatewayMcpUserCredentialsTab";
import {
  GatewayMcpVirtualServerForm,
  type GatewayMcpVirtualServerFormSubmitValues,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/GatewayMcpVirtualServerForm";
import {
  ConnectedGatewayMcpVirtualServerToolPickerDialog,
  type ToolPickerDialogState,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/components/GatewayMcpVirtualServerToolPickerDialog/ConnectedGatewayMcpVirtualServerToolPickerDialog";
import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import {
  GatewayMcpVirtualSourcesTable,
  type GatewayMcpVirtualSourceTableRow,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualSourcesTable/GatewayMcpVirtualSourcesTable";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { getGatewayMcpOAuthErrorMessage } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { formatDeleteGatewayMcpServerText } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import {
  GATEWAY_MCP_DETAIL_TABS,
  GATEWAY_MCP_TABS,
  type GatewayMcpDetailTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import {
  type GatewayMcpServerFormValues,
  toGatewayMcpAuthInput,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import {
  useGatewayMcpUserCredentialControl,
  useGatewayMcpUserCredentialControls,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
  GatewayMcpSelectableSourceRow,
  GatewayMcpServerAuthInput,
  GatewayMcpServerRow,
  GatewayMcpVirtualServerSourceInput,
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

  const updateVirtualMutation = api.aiGateway.mcp.updateVirtual.useMutation({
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

  const loadedServer = serverQuery.data?.server ?? null;
  const isVirtualServer = loadedServer?.type === "VIRTUAL";
  const serverAuthType = loadedServer?.authType;
  const isUserScopedServer =
    !isVirtualServer &&
    (serverAuthType === "API_KEY_USER" || serverAuthType === "OAUTH_USER");
  const requiresUserAuth =
    isUserScopedServer && !loadedServer?.hasUserCredential;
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
        !isVirtualServer &&
        !requiresUserAuth &&
        activeTab === GATEWAY_MCP_DETAIL_TABS.tools,
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const selectableSourcesQuery =
    api.aiGateway.mcp.listSelectableSources.useQuery(
      { orgId: organizationId ?? "" },
      {
        enabled:
          isServerQueryEnabled &&
          isVirtualServer &&
          activeTab === GATEWAY_MCP_DETAIL_TABS.tools,
      },
    );

  const oauthErrorMessage =
    router.query.oauth_status === "error"
      ? getGatewayMcpOAuthErrorMessage(
          typeof router.query.oauth_error === "string"
            ? router.query.oauth_error
            : undefined,
        )
      : null;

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
    server: isVirtualServer ? null : loadedServer,
    oauthErrorMessage:
      activeTab === GATEWAY_MCP_DETAIL_TABS.connect ? oauthErrorMessage : null,
    onAfterDelete: () => clearOAuthQueryParams(GATEWAY_MCP_DETAIL_TABS.connect),
  });

  const virtualUserCredentials = useGatewayMcpUserCredentialControls({
    organizationId: organizationId ?? "",
    alsoInvalidateServerId: isVirtualServer ? serverId : undefined,
    servers: isVirtualServer
      ? (loadedServer?.virtualSources ?? []).map((source) => ({
          id: source.serverId,
          name: source.serverName,
          authType: source.authType,
          hasUserCredential: source.hasUserCredential,
          userCredentialDisplayKey: source.userCredentialDisplayKey,
        }))
      : [],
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
  const virtualListHref = `${listHref}?tab=${GATEWAY_MCP_TABS.virtualServers}`;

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
  const isVirtual = server.type === "VIRTUAL";
  const tabsProps = buildDetailTabs(
    organizationId,
    server.id,
    activeTab,
    canConnect,
    canManageCredentials,
  );
  const canRefreshTools = getCanRefreshTools({
    isVirtual,
    isUserScopedServer,
    canManageGateway: access.canManageGateway,
    canConnect,
    hasUserCredential: server.hasUserCredential,
  });
  const requiredAuthMode = isVirtual
    ? null
    : getRequiredAuthMode(server.authType, server.hasUserCredential);
  const oauthControl =
    userCredentialControl?.mode === "oauth" ? userCredentialControl : null;
  const headerAuthAction =
    requiredAuthMode !== null &&
    canConnect &&
    activeTab !== GATEWAY_MCP_DETAIL_TABS.connect
      ? renderHeaderAuthAction({
          organizationId,
          serverId: server.id,
          requiredAuthMode,
          isAuthorizing: oauthControl?.isAuthorizing,
          onAuthorize: oauthControl?.onAuthorize,
        })
      : null;

  const handleSaveRemoteSettings = async (
    values: GatewayMcpServerFormValues,
  ) => {
    setSavedNotice(false);
    const patch = buildServerUpdatePatch(values, server);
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

  const handleSaveVirtualSettings = async (
    values: GatewayMcpVirtualServerFormSubmitValues,
  ) => {
    setSavedNotice(false);
    try {
      await updateVirtualMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
        instructions: values.instructions,
        sources: server.virtualSources.map((source) => ({
          serverId: source.serverId,
          tools: source.tools,
        })),
      });
      await invalidateMcpServers({ updatedServerId: server.id });
      setSavedNotice(true);
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
    }
  };

  const handleSaveVirtualSources = async (
    nextSources: GatewayMcpVirtualServerSourceInput[],
  ) => {
    try {
      await updateVirtualMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
        instructions: server.instructions,
        sources: nextSources,
      });
      await invalidateMcpServers({ updatedServerId: server.id });
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
      throw error;
    }
  };

  const handleConfirmDelete = async () => {
    try {
      await deleteMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
      });
      await invalidateMcpServers({ deletedServerId: server.id });
      await router.push(isVirtual ? virtualListHref : listHref);
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
      throw error;
    }
  };

  const handleDismissDelete = () => {
    if (deleteMutation.status !== "idle") deleteMutation.reset();
  };

  const breadcrumb = isVirtual
    ? [
        { name: "MCP Gateway", href: listHref },
        { name: "Virtual servers", href: virtualListHref },
        { name: server.name },
      ]
    : [{ name: "MCP Gateway", href: listHref }, { name: server.name }];

  const connectHref = buildGatewayMcpServerPath(organizationId, server.id, {
    tab: GATEWAY_MCP_DETAIL_TABS.connect,
  });

  return (
    <ConfirmationDialogController
      title={`Delete ${server.name}`}
      text={formatDeleteGatewayMcpServerText(server.name, server.type)}
      confirmLabel={isVirtual ? "Delete virtual server" : "Delete server"}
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
      {({ openDialog: openDeleteDialog }) => {
        let actionButtonsRight = headerAuthAction;
        if (isVirtual) {
          if (
            activeTab === GATEWAY_MCP_DETAIL_TABS.settings &&
            access.canManageGateway
          ) {
            actionButtonsRight = (
              <Button
                type="button"
                variant="outline"
                icon={Trash2}
                text="Delete"
                disabled={deleteMutation.isPending}
                onClick={openDeleteDialog}
              />
            );
          } else if (
            activeTab !== GATEWAY_MCP_DETAIL_TABS.connect &&
            canConnect
          ) {
            actionButtonsRight = <Button text="Connect" href={connectHref} />;
          }
        }

        return (
          <Page
            headerProps={{
              title: server.name,
              titleBadges: isVirtual ? (
                <Badge color="filled" size="sm" text="Virtual server" />
              ) : undefined,
              className: "ph-no-capture",
              breadcrumb,
              actionButtonsRight,
              tabsProps,
            }}
          >
            {activeTab === GATEWAY_MCP_DETAIL_TABS.tools && isVirtual ? (
              <VirtualServerToolsTab
                organizationId={organizationId}
                server={server}
                selectableServers={selectableSourcesQuery.data?.servers ?? []}
                isLoadingSelectableServers={selectableSourcesQuery.isPending}
                canManage={access.canManageGateway}
                isSaving={updateVirtualMutation.isPending}
                errorMessage={
                  updateVirtualMutation.isError
                    ? (updateVirtualMutation.error?.message ??
                      "Could not update virtual server.")
                    : null
                }
                limitAccessHref={
                  access.canManageGateway
                    ? `${listHref}?tab=${GATEWAY_MCP_TABS.policies}`
                    : undefined
                }
                onSaveSources={handleSaveVirtualSources}
              />
            ) : null}

            {activeTab === GATEWAY_MCP_DETAIL_TABS.tools && !isVirtual ? (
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
                accessPoliciesHref={
                  access.canManageGateway
                    ? `${listHref}?tab=${GATEWAY_MCP_TABS.policies}`
                    : undefined
                }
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
                    userCredential={
                      isVirtual ? undefined : userCredentialControl
                    }
                    virtualUserCredentials={
                      isVirtual ? virtualUserCredentials : undefined
                    }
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

            {activeTab === GATEWAY_MCP_DETAIL_TABS.settings && isVirtual ? (
              <GatewayMcpVirtualServerForm
                key={`${server.id}-${server.updatedAt.getTime()}`}
                mode="edit"
                organizationId={organizationId}
                gatewayBaseUrl={gatewayBaseUrl}
                initialValues={{
                  name: server.name,
                  instructions: server.instructions ?? "",
                  sources: server.virtualSources.map((source) => ({
                    serverId: source.serverId,
                    serverName: source.serverName,
                    tools: source.tools,
                  })),
                }}
                readOnly={!access.canManageGateway}
                isSubmitting={updateVirtualMutation.isPending}
                errorMessage={
                  updateVirtualMutation.isError
                    ? (updateVirtualMutation.error?.message ??
                      "Could not save changes.")
                    : null
                }
                savedNotice={savedNotice}
                onSubmit={handleSaveVirtualSettings}
              />
            ) : null}

            {activeTab === GATEWAY_MCP_DETAIL_TABS.settings && !isVirtual ? (
              <GatewayMcpServerSettingsForm
                key={`${server.id}-${server.updatedAt.getTime()}`}
                gatewayBaseUrl={gatewayBaseUrl}
                oauthCallbackUrl={oauthCallbackUrl}
                initialValues={{
                  name: server.name,
                  url: server.url ?? "",
                  authType: server.authType,
                  authHeaderName:
                    server.authHeaderName ??
                    GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
                  authHeaderPrefix:
                    server.authType === "NONE" ||
                    server.authType === "OAUTH_USER" ||
                    server.authType === "OAUTH_CLIENT_CREDENTIALS"
                      ? GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX
                      : (server.authHeaderPrefix ?? ""),
                  authHeaderValue: "",
                  oauthRegistrationMode:
                    server.authType === "OAUTH_CLIENT_CREDENTIALS"
                      ? "static"
                      : (server.oauthConfig?.registrationMode ?? "automatic"),
                  oauthTokenUrl: server.oauthConfig?.tokenUrlOverride ?? "",
                  oauthClientId: server.oauthConfig?.clientId ?? "",
                  oauthClientSecret: "",
                  oauthScopes: server.oauthConfig?.scopes ?? "",
                  disabledCapabilities: server.disabledCapabilities,
                }}
                existingServer={{
                  url: server.url ?? "",
                  authType: server.authType,
                  hasSharedCredential: server.hasSharedCredential,
                  oauthConfig: server.oauthConfig,
                }}
                readOnly={!access.canManageGateway}
                isSubmitting={updateMutation.isPending}
                errorMessage={
                  updateMutation.isError
                    ? (updateMutation.error?.message ??
                      "Could not save changes.")
                    : null
                }
                savedNotice={savedNotice}
                onSubmit={handleSaveRemoteSettings}
                onRequestDelete={
                  access.canManageGateway ? openDeleteDialog : undefined
                }
              />
            ) : null}
          </Page>
        );
      }}
    </ConfirmationDialogController>
  );
}

function VirtualServerToolsTab({
  organizationId,
  server,
  selectableServers,
  isLoadingSelectableServers,
  canManage,
  isSaving,
  errorMessage,
  limitAccessHref,
  onSaveSources,
}: {
  organizationId: string;
  server: GatewayMcpServerRow;
  selectableServers: readonly GatewayMcpSelectableSourceRow[];
  isLoadingSelectableServers: boolean;
  canManage: boolean;
  isSaving: boolean;
  errorMessage: string | null;
  limitAccessHref?: string;
  onSaveSources: (
    nextSources: GatewayMcpVirtualServerSourceInput[],
  ) => Promise<void>;
}) {
  const [toolCounts, setToolCounts] = useState<Record<string, number>>({});
  const selectableById = new Map(selectableServers.map((s) => [s.id, s]));
  const addedIds = new Set(server.virtualSources.map((s) => s.serverId));
  const availableServers = selectableServers.filter((s) => !addedIds.has(s.id));

  const tableRows: GatewayMcpVirtualSourceTableRow[] =
    server.virtualSources.map((source) => {
      const liveServer = selectableById.get(source.serverId);
      const authState = getVirtualServerSourceAuthState({
        authType: liveServer?.authType ?? source.authType,
        hasSharedCredential: liveServer?.hasSharedCredential ?? true,
        hasUserCredential:
          liveServer?.hasUserCredential ?? source.hasUserCredential,
      });
      return {
        serverId: source.serverId,
        serverName: liveServer?.name ?? source.serverName,
        tools: source.tools,
        totalToolCount:
          toolCounts[source.serverId] ?? liveServer?.cachedToolCount ?? null,
        authState,
      };
    });

  const toSelectableRow = (
    serverId: string,
  ): GatewayMcpSelectableSourceRow | null => {
    const live = selectableById.get(serverId);
    if (live) return live;
    const existing = server.virtualSources.find((s) => s.serverId === serverId);
    if (!existing) return null;
    return {
      id: existing.serverId,
      name: existing.serverName,
      authType: existing.authType,
      hasSharedCredential: true,
      hasUserCredential: existing.hasUserCredential,
      userCredentialDisplayKey: existing.userCredentialDisplayKey,
      userCredentialExpiresAt: null,
      cachedToolCount: null,
    };
  };

  return (
    <DialogController<ToolPickerDialogState>
      renderDialog={({ state, closeDialog }) => {
        const existingTools =
          server.virtualSources.find((s) => s.serverId === state.server.id)
            ?.tools ?? [];
        return (
          <ConnectedGatewayMcpVirtualServerToolPickerDialog
            organizationId={organizationId}
            state={state}
            initialSelectedTools={existingTools}
            isSubmitting={isSaving}
            onConfirm={(targetServer, tools) => {
              const current = server.virtualSources.map((s) => ({
                serverId: s.serverId,
                tools: s.tools,
              }));
              const next = current.some((s) => s.serverId === targetServer.id)
                ? current.map((s) =>
                    s.serverId === targetServer.id ? { ...s, tools } : s,
                  )
                : [...current, { serverId: targetServer.id, tools }];
              onSaveSources(next)
                .then(closeDialog)
                .catch(() => {});
            }}
            onToolsCountLoaded={(id, count) =>
              setToolCounts((prev) =>
                prev[id] === count ? prev : { ...prev, [id]: count },
              )
            }
            onClose={closeDialog}
          />
        );
      }}
    >
      {({ openDialog }) => (
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className="flex max-w-5xl flex-col gap-4">
            {errorMessage ? (
              <Banner variant="error" title="Could not update virtual server">
                {errorMessage}
              </Banner>
            ) : null}

            <GatewayMcpVirtualSourcesTable
              tableName="gateway-mcp-virtual-detail-sources"
              sources={tableRows}
              availableServers={availableServers}
              totalSelectableCount={selectableServers.length}
              isLoadingServers={isLoadingSelectableServers}
              canEdit={canManage}
              canRemoveLastSource={false}
              isUpdating={isSaving}
              limitAccessHref={limitAccessHref}
              onSelectServerToAdd={(targetServer) =>
                openDialog({ mode: "add", server: targetServer })
              }
              onEditTools={(targetId) => {
                const row = toSelectableRow(targetId);
                if (row) openDialog({ mode: "edit", server: row });
              }}
              onRemoveServer={(targetId) => {
                const next = server.virtualSources
                  .filter((s) => s.serverId !== targetId)
                  .map((s) => ({ serverId: s.serverId, tools: s.tools }));
                if (next.length === 0) return;
                onSaveSources(next).catch(() => {});
              }}
            />
          </div>
        </div>
      )}
    </DialogController>
  );
}

function buildServerUpdatePatch(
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

function getCanRefreshTools(params: {
  isVirtual: boolean;
  isUserScopedServer: boolean;
  canManageGateway: boolean;
  canConnect: boolean;
  hasUserCredential: boolean;
}): boolean {
  if (params.isVirtual) return params.canManageGateway;
  if (params.isUserScopedServer) {
    return params.canConnect && params.hasUserCredential;
  }
  return params.canManageGateway;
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
  isAuthorizing,
  onAuthorize,
}: {
  organizationId: string;
  serverId: string;
  requiredAuthMode: "oauth" | "api_key";
  isAuthorizing?: boolean;
  onAuthorize?: () => Promise<void> | void;
}): ReactNode {
  if (requiredAuthMode === "oauth") {
    return (
      <Button
        type="button"
        icon={ArrowUpRight}
        text="Sign in with OAuth"
        loading={isAuthorizing}
        disabled={isAuthorizing}
        onClick={() => {
          Promise.resolve(onAuthorize?.()).catch(() => {});
        }}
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
      { value: GATEWAY_MCP_DETAIL_TABS.tools, label: "Tools", href },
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
