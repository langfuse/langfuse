import { useRouter } from "next/router";
import { useEffect, useState } from "react";

import Page from "@/src/components/layouts/Page";
import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { ConnectedGatewayMcpConnectPanel } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/ConnectedGatewayMcpConnectPanel";
import { GatewayMcpServerSettingsForm } from "@/src/features/ai-gateway/components/GatewayMcpServerDetailPage/components/GatewayMcpServerSettingsForm/GatewayMcpServerSettingsForm";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import {
  GATEWAY_MCP_AUTH_LABELS,
  GATEWAY_MCP_STATUS_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_DETAIL_TABS,
  type GatewayMcpDetailTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { getGatewayMcpStatusBadgeColor } from "@/src/features/ai-gateway/fns/getGatewayMcpStatusBadgeColor";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type {
  GatewayMcpCapability,
  GatewayMcpServerStatus,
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
  const activeTab = toDetailTab(router.query.tab);
  const [dismissedCreatedBanner, setDismissedCreatedBanner] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const access = useGatewaySettingsAccess(organizationId);
  const invalidateMcpServers = useInvalidateGatewayMcpServers(
    organizationId ?? "",
  );

  const shouldRedirectAway = organizationId !== undefined && !access.showMcp;

  useEffect(() => {
    if (shouldRedirectAway && organizationId) {
      router.replace(buildGatewayPagePath(organizationId));
    }
  }, [shouldRedirectAway, organizationId, router]);

  const updateMutation = api.aiGateway.mcp.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const deleteMutation = api.aiGateway.mcp.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const serverQuery = api.aiGateway.mcp.getById.useQuery(
    {
      orgId: organizationId ?? "",
      id: serverId ?? "",
    },
    {
      enabled:
        organizationId !== undefined &&
        serverId !== undefined &&
        access.showMcp &&
        !access.showNotDeployedNotice &&
        !deleteMutation.isSuccess &&
        (access.canManageGateway || access.isIngestionConfigured !== false),
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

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
  const showCreatedBanner =
    router.query.created === "1" && !dismissedCreatedBanner;
  const tabsProps = buildDetailTabs(organizationId, server.id, activeTab);

  const handleGoToConnect = () => {
    router.push(
      buildGatewayMcpServerPath(organizationId, server.id, {
        tab: GATEWAY_MCP_DETAIL_TABS.connect,
      }),
    );
  };

  const handleSaveSettings = async (values: GatewayMcpServerFormValues) => {
    setSavedNotice(false);
    const trimmedName = values.name.trim();
    const trimmedUrl = values.url.trim();
    const patch: {
      name?: string;
      url?: string;
      status?: GatewayMcpServerStatus;
      disabledCapabilities?: GatewayMcpCapability[];
    } = {};

    if (trimmedName !== server.name) patch.name = trimmedName;
    if (trimmedUrl !== server.url) patch.url = trimmedUrl;
    if (values.status !== server.status) patch.status = values.status;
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

  const handleDismissCreatedBanner = () => {
    setDismissedCreatedBanner(true);
  };

  return (
    <Page
      headerProps={{
        title: server.name,
        breadcrumb: [
          { name: "MCP Gateway", href: listHref },
          { name: server.name },
        ],
        titleBadges: (
          <>
            <Badge
              color="filled"
              size="md"
              text={GATEWAY_MCP_AUTH_LABELS[server.authType]}
            />
            <Badge
              color={getGatewayMcpStatusBadgeColor(server.status)}
              size="md"
              text={GATEWAY_MCP_STATUS_LABELS[server.status]}
            />
          </>
        ),
        actionButtonsRight:
          activeTab !== GATEWAY_MCP_DETAIL_TABS.connect ? (
            <Button text="Connect" onClick={handleGoToConnect} />
          ) : undefined,
        tabsProps,
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="flex flex-col gap-4">
          {showCreatedBanner ? (
            <div className="max-w-3xl">
              <Banner
                variant="success"
                title={`${server.name} is ready`}
                onDismiss={handleDismissCreatedBanner}
                actions={
                  activeTab !== GATEWAY_MCP_DETAIL_TABS.connect
                    ? [{ text: "Connect", onClick: handleGoToConnect }]
                    : undefined
                }
              >
                Connect your client to start using this MCP server through the
                AI Gateway.
              </Banner>
            </div>
          ) : null}

          {activeTab === GATEWAY_MCP_DETAIL_TABS.connect ? (
            <div className="max-w-3xl">
              <ConnectedGatewayMcpConnectPanel
                organizationId={organizationId}
                serverName={server.name}
                gatewayBaseUrl={gatewayBaseUrl}
              />
            </div>
          ) : (
            <ConfirmationDialogController
              title={`Delete ${server.name}`}
              text={`Delete the "${server.name}" MCP server? Clients pointed at its gateway endpoint will immediately fail until a server with the same name is recreated.`}
              confirmLabel="Delete server"
              variant="destructive"
              noCapture
              loading={deleteMutation.isPending}
              error={
                deleteMutation.isError
                  ? (deleteMutation.error?.message ??
                    "Could not delete server.")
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
                    status: server.status,
                    disabledCapabilities: server.disabledCapabilities,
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
                  onSubmit={handleSaveSettings}
                  onRequestDelete={
                    access.canManageGateway ? openDialog : undefined
                  }
                />
              )}
            </ConfirmationDialogController>
          )}
        </div>
      </div>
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
  if (tab === GATEWAY_MCP_DETAIL_TABS.settings) {
    return GATEWAY_MCP_DETAIL_TABS.settings;
  }
  return GATEWAY_MCP_DETAIL_TABS.connect;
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
): PageTabsProps {
  const href = buildGatewayMcpServerPath(organizationId, serverId);
  return {
    activeTab,
    tabs: [
      { value: GATEWAY_MCP_DETAIL_TABS.connect, label: "Connect", href },
      {
        value: GATEWAY_MCP_DETAIL_TABS.settings,
        label: "Settings",
        href,
        querySelector: () => ({ tab: GATEWAY_MCP_DETAIL_TABS.settings }),
      },
    ],
  };
}
