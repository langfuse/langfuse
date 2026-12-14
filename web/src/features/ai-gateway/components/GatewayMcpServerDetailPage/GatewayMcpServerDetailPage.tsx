import { useRouter } from "next/router";
import { useEffect, useState } from "react";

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
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useGatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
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

  const canManageCredentials =
    access.canManageGateway &&
    serverQuery.data?.server.authType === "API_KEY_USER";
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
      enabled: isServerQueryEnabled && Boolean(serverQuery.data),
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const userCredentialsQuery = api.aiGateway.mcp.listUserCredentials.useQuery(
    {
      orgId: organizationId ?? "",
      id: serverId ?? "",
    },
    {
      enabled: isServerQueryEnabled && canManageCredentials,
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const userCredentialControl = useGatewayMcpUserCredentialControl({
    organizationId: organizationId ?? "",
    server: serverQuery.data?.server ?? null,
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

  const { server, gatewayBaseUrl } = serverQuery.data;
  const toolsCount =
    toolsQuery.data &&
    (toolsQuery.data.tools.length > 0 || toolsQuery.data.error === null)
      ? toolsQuery.data.tools.length
      : undefined;
  const credentialsCount = userCredentialsQuery.data?.credentials.length;
  const tabsProps = buildDetailTabs(
    organizationId,
    server.id,
    activeTab,
    toolsCount,
    canConnect,
    canManageCredentials,
    credentialsCount,
  );
  const canRefreshTools =
    access.canManageGateway ||
    (server.authType === "API_KEY_USER" &&
      canConnect &&
      server.hasUserCredential);

  const handleSaveSettings = async (values: GatewayMcpServerFormValues) => {
    setSavedNotice(false);
    const trimmedName = values.name.trim();
    const trimmedUrl = values.url.trim();
    const trimmedHeaderName = values.authHeaderName.trim();
    const trimmedHeaderPrefix = values.authHeaderPrefix.trim() || null;
    const trimmedHeaderValue = values.authHeaderValue.trim();

    const patch: {
      name?: string;
      url?: string;
      authType?: GatewayMcpAuthType;
      authHeaderName?: string | null;
      authHeaderPrefix?: string | null;
      authHeaderValue?: string;
      disabledCapabilities?: GatewayMcpCapability[];
    } = {};

    if (trimmedName !== server.name) patch.name = trimmedName;
    if (trimmedUrl !== server.url) patch.url = trimmedUrl;
    if (values.authType !== server.authType) patch.authType = values.authType;

    if (values.authType !== "NONE") {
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
        tabsProps,
      }}
    >
      {activeTab === GATEWAY_MCP_DETAIL_TABS.tools ? (
        <ConnectedGatewayMcpServerToolsTab
          organizationId={organizationId}
          serverId={server.id}
          isLoading={
            toolsQuery.isPending || (toolsQuery.isFetching && !toolsQuery.data)
          }
          data={toolsQuery.data}
          queryError={
            toolsQuery.isError
              ? (toolsQuery.error?.message ?? "Could not load tools.")
              : null
          }
          isToolsCapabilityDisabled={server.disabledCapabilities.includes(
            "TOOLS",
          )}
          canManage={canRefreshTools}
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
          isLoading={
            userCredentialsQuery.isPending ||
            (userCredentialsQuery.isFetching && !userCredentialsQuery.data)
          }
          credentials={userCredentialsQuery.data?.credentials ?? []}
          queryError={
            userCredentialsQuery.isError
              ? (userCredentialsQuery.error?.message ??
                "Could not load user credentials.")
              : null
          }
        />
      ) : null}

      {activeTab === GATEWAY_MCP_DETAIL_TABS.settings ? (
        <ConfirmationDialogController
          title={`Delete ${server.name}`}
          text={`Delete the "${server.name}" MCP server? Clients pointed at its gateway endpoint will immediately fail until a server with the same name is recreated.`}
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
              initialValues={{
                name: server.name,
                url: server.url,
                authType: server.authType,
                authHeaderName:
                  server.authHeaderName ?? GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
                authHeaderPrefix:
                  server.authType === "NONE"
                    ? GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX
                    : (server.authHeaderPrefix ?? ""),
                authHeaderValue: "",
                disabledCapabilities: server.disabledCapabilities,
              }}
              existingServer={{
                url: server.url,
                authType: server.authType,
                hasSharedCredential: server.hasSharedCredential,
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
  toolsCount: number | undefined,
  canConnect: boolean,
  canManageCredentials: boolean,
  credentialsCount: number | undefined,
): PageTabsProps {
  const href = buildGatewayMcpServerPath(organizationId, serverId);
  return {
    activeTab,
    tabs: [
      {
        value: GATEWAY_MCP_DETAIL_TABS.tools,
        label: "Tools",
        count: toolsCount,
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
              count: credentialsCount,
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
