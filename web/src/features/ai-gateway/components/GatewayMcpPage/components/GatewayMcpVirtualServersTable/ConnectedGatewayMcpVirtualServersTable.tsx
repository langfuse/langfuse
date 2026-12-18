import { useRouter } from "next/router";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { GatewayMcpConnectDialog } from "@/src/features/ai-gateway/components/GatewayMcpConnectDialog/GatewayMcpConnectDialog";
import { formatDeleteGatewayMcpVirtualServerText } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import type { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
import { useGatewayMcpVirtualUserCredentials } from "@/src/features/ai-gateway/hooks/useGatewayMcpVirtualUserCredentials";
import { useGatewayOrgTableMultiSelect } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableMultiSelect";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { GatewayMcpVirtualServersTable } from "./GatewayMcpVirtualServersTable";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

export type ConnectedGatewayMcpVirtualServersTableProps = {
  organizationId: string;
  canManage: boolean;
  canConnect: boolean;
  table: ReturnType<typeof useGatewayMcpServersTableState>;
};

export function ConnectedGatewayMcpVirtualServersTable({
  organizationId,
  canManage,
  canConnect,
  table,
}: ConnectedGatewayMcpVirtualServersTableProps) {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const deleteMutation = api.aiGateway.mcp.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const rows = table.servers.data?.servers;
  const totalCount = table.servers.data?.totalCount ?? null;
  const { selectColumn, multiSelect } =
    useGatewayOrgTableMultiSelect<GatewayMcpServerRow>({
      tableName: "gateway-mcp-virtual-servers",
      rows,
      totalCount,
      pagination: table.pagination.state,
      selectionStore: table.selectionStore,
    });

  const resolvedGatewayBaseUrl =
    table.servers.data?.gatewayBaseUrl ??
    (typeof window !== "undefined"
      ? getGatewayBaseUrl(new URL(window.location.origin))
      : "https://gateway.cloud.langfuse.com/v1");

  const tableData = toAsyncTableData(table.servers);

  const handleRowClick = (row: GatewayMcpServerRow) => {
    router.push(buildGatewayMcpServerPath(organizationId, row.id));
  };

  const handleEditServer = (row: GatewayMcpServerRow) => {
    router.push(
      buildGatewayMcpServerPath(organizationId, row.id, {
        tab: GATEWAY_MCP_DETAIL_TABS.settings,
      }),
    );
  };

  const handleDeleteConfirm = async (row: GatewayMcpServerRow) => {
    try {
      const wasSelected = Boolean(
        table.selectionStore.getState().rowSelection[row.id],
      );
      await deleteMutation.mutateAsync({
        orgId: organizationId,
        id: row.id,
      });
      table.clampPageAfterDelete(1);
      if (wasSelected) table.clearSelection();
      await invalidateMcpServers({ deletedServerId: row.id });
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
      throw error;
    }
  };

  const handleDeleteDismiss = () => {
    if (deleteMutation.status !== "idle") deleteMutation.reset();
  };

  return (
    <DialogController<GatewayMcpServerRow>
      renderDialog={({ state: initialServer }) => {
        const liveServer =
          rows?.find((candidate) => candidate.id === initialServer.id) ??
          initialServer;
        return (
          <ConnectedVirtualServerConnectDialog
            organizationId={organizationId}
            server={liveServer}
            gatewayBaseUrl={resolvedGatewayBaseUrl}
            canConnect={canConnect}
          />
        );
      }}
    >
      {({ openDialog: openConnectDialog }) => (
        <ConfirmationDialogController<GatewayMcpServerRow>
          title={(server) => `Delete ${server.name}`}
          text={(server) =>
            formatDeleteGatewayMcpVirtualServerText(server.name)
          }
          confirmLabel="Delete virtual server"
          variant="destructive"
          noCapture
          loading={deleteMutation.isPending}
          error={
            deleteMutation.isError
              ? (deleteMutation.error?.message ??
                "Could not delete virtual server.")
              : undefined
          }
          onConfirm={handleDeleteConfirm}
          onAfterDismiss={handleDeleteDismiss}
        >
          {({ openDialog: openDeleteDialog }) => (
            <GatewayMcpVirtualServersTable
              canManage={canManage}
              canConnect={canConnect}
              data={tableData}
              search={table.search}
              selectColumn={selectColumn}
              multiSelect={multiSelect}
              pagination={{
                mode: "offset",
                totalCount,
                state: table.pagination.state,
                onChange: table.pagination.onChange,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
              }}
              onRowClick={handleRowClick}
              onConnectServer={openConnectDialog}
              onEditServer={handleEditServer}
              onDeleteServer={openDeleteDialog}
            />
          )}
        </ConfirmationDialogController>
      )}
    </DialogController>
  );
}

function ConnectedVirtualServerConnectDialog({
  organizationId,
  server,
  gatewayBaseUrl,
  canConnect,
}: {
  organizationId: string;
  server: GatewayMcpServerRow;
  gatewayBaseUrl: string;
  canConnect: boolean;
}) {
  const virtualUserCredentials = useGatewayMcpVirtualUserCredentials({
    organizationId,
    virtualServerId: server.id,
    sources: server.virtualSources,
    returnPath: buildGatewayMcpServerPath(organizationId, server.id, {
      tab: GATEWAY_MCP_DETAIL_TABS.connect,
    }),
  });

  return (
    <GatewayMcpConnectDialog
      serverName={server.name}
      endpointUrl={buildGatewayMcpEndpointUrl(gatewayBaseUrl, server.name)}
      manageApiKeysHref={
        canConnect
          ? buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.apiKeys)
          : undefined
      }
      virtualUserCredentials={virtualUserCredentials}
    />
  );
}

function toAsyncTableData(query: {
  isError: boolean;
  error: { message: string } | null;
  isPending: boolean;
  data?: { servers: GatewayMcpServerRow[] };
}): AsyncTableData<GatewayMcpServerRow[]> {
  if (query.isError) {
    return {
      status: "error",
      error: query.error?.message ?? "Could not load virtual servers.",
    };
  }
  if (query.isPending || !query.data) return { status: "loading" };
  return { status: "success", data: query.data.servers };
}
