import { useRouter } from "next/router";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import Page from "@/src/components/layouts/Page";
import {
  GatewayMcpVirtualServerForm,
  type GatewayMcpVirtualServerCreateDraft,
  type GatewayMcpVirtualServerCreateSubmitValues,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/GatewayMcpVirtualServerForm";
import { ConnectedGatewayMcpVirtualSourcesTable } from "@/src/features/ai-gateway/components/GatewayMcpVirtualSourcesTable/ConnectedGatewayMcpVirtualSourcesTable";
import { GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { getClientGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getClientGatewayBaseUrl";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const EMPTY_DRAFT: GatewayMcpVirtualServerCreateDraft = {
  name: "",
  instructions: "",
  sources: [],
};

export function GatewayMcpVirtualServerCreatePage() {
  const router = useRouter();
  const organization = useQueryOrganization();
  const organizationId = organization?.id;
  const access = useGatewaySettingsAccess(organizationId);
  const invalidateMcpServers = useInvalidateGatewayMcpServers(
    organizationId ?? "",
  );

  const selectableSourcesQuery = api.aiGateway.mcp.list.useQuery(
    {
      orgId: organizationId ?? "",
      type: "REMOTE",
      page: 0,
      limit: GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
    },
    {
      enabled:
        organizationId !== undefined &&
        access.showMcp &&
        access.canManageGateway &&
        !access.showNotDeployedNotice,
    },
  );

  const createMutation = api.aiGateway.mcp.createVirtual.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  if (!organizationId || access.isSetupStatusPending) {
    return (
      <Page withPadding headerProps={{ title: "New virtual server" }}>
        <div className="bg-skeleton h-96 max-w-3xl rounded-lg" />
      </Page>
    );
  }

  const mcpListHref = buildGatewayPagePath(
    organizationId,
    GATEWAY_PAGE_SLUGS.mcp,
  );
  const virtualServersHref = `${mcpListHref}?tab=${GATEWAY_MCP_TABS.virtualServers}`;

  if (!access.showMcp || !access.canManageGateway) {
    return (
      <Page
        withPadding
        headerProps={{
          title: "New virtual server",
          breadcrumb: [
            { name: "MCP Gateway", href: mcpListHref },
            { name: "Virtual servers", href: virtualServersHref },
            { name: "New" },
          ],
        }}
      >
        <Banner
          variant="error"
          title="You don't have access to create virtual MCP servers"
          actions={[{ text: "Back to MCP Gateway", href: mcpListHref }]}
        >
          Ask an organization administrator to create or edit virtual MCP
          servers.
        </Banner>
      </Page>
    );
  }

  const handleSubmit = async (
    values: GatewayMcpVirtualServerCreateSubmitValues,
  ) => {
    try {
      const created = await createMutation.mutateAsync({
        orgId: organizationId,
        name: values.name,
        instructions: values.instructions,
        sources: values.sources,
      });
      await invalidateMcpServers({ updatedServerId: created.id });
      await router.push(buildGatewayMcpServerPath(organizationId, created.id));
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
    }
  };

  return (
    <Page
      headerProps={{
        title: "New virtual server",
        breadcrumb: [
          { name: "MCP Gateway", href: mcpListHref },
          { name: "Virtual servers", href: virtualServersHref },
          { name: "New" },
        ],
      }}
    >
      <GatewayMcpVirtualServerForm
        key={organizationId}
        gatewayBaseUrl={getClientGatewayBaseUrl(
          selectableSourcesQuery.data?.gatewayBaseUrl,
        )}
        initialValues={EMPTY_DRAFT}
        isSubmitting={createMutation.isPending}
        errorMessage={
          createMutation.isError
            ? (createMutation.error?.message ??
              "Could not create virtual server.")
            : null
        }
        cancelHref={virtualServersHref}
        renderSources={({ sources, onChangeSources }) => (
          <ConnectedGatewayMcpVirtualSourcesTable
            tableName="gateway-mcp-virtual-create-sources"
            description="Add the servers to include, then choose which of their tools clients see."
            organizationId={organizationId}
            sources={sources}
            canEdit
            addButtonVariant="secondary"
            onChangeSources={onChangeSources}
          />
        )}
        onSubmit={handleSubmit}
      />
    </Page>
  );
}
