import { useRouter } from "next/router";
import { useStore } from "zustand";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { GatewayMcpConnectDialog } from "@/src/features/ai-gateway/components/GatewayMcpConnectDialog/GatewayMcpConnectDialog";
import { GatewayMcpServersTable } from "@/src/features/ai-gateway/components/GatewayMcpPage/components/GatewayMcpServersTable/GatewayMcpServersTable";
import { formatDeleteGatewayMcpServerText } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import type { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
import { useGatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import { useGatewayOrgTableMultiSelect } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableMultiSelect";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

export type ConnectedGatewayMcpServersTableProps = {
  organizationId: string;
  canManage: boolean;
  canConnect: boolean;
  table: ReturnType<typeof useGatewayMcpServersTableState>;
};

export function ConnectedGatewayMcpServersTable({
  organizationId,
  canManage,
  canConnect,
  table,
}: ConnectedGatewayMcpServersTableProps) {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const deleteMutation = api.aiGateway.mcp.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const rows = table.servers.data?.servers;
  const totalCount = table.servers.data?.totalCount ?? null;
  const rowSelection = useStore(
    table.selectionStore,
    (state) => state.rowSelection,
  );
  const selectAll = useStore(table.selectionStore, (state) => state.selectAll);
  const selectedCount = Object.keys(rowSelection).filter(
    (id) => rowSelection[id],
  ).length;
  const pageSelectedCount = (rows ?? []).filter((row) =>
    Boolean(rowSelection[row.id]),
  ).length;
  const { selectColumn } = useGatewayOrgTableMultiSelect<GatewayMcpServerRow>({
    tableName: "gateway-mcp-servers",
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
          <ConnectedServerConnectDialog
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
          text={(server) => formatDeleteGatewayMcpServerText(server.name)}
          confirmLabel="Delete server"
          variant="destructive"
          noCapture
          loading={deleteMutation.isPending}
          error={
            deleteMutation.isError
              ? (deleteMutation.error?.message ?? "Could not delete server.")
              : undefined
          }
          onConfirm={handleDeleteConfirm}
          onAfterDismiss={handleDeleteDismiss}
        >
          {({ openDialog: openDeleteDialog }) => (
            <GatewayMcpServersTable
              canManage={canManage}
              canConnect={canConnect}
              data={tableData}
              search={table.search}
              selectColumn={selectColumn}
              selection={{
                selectAll,
                onSelectAll: () =>
                  table.selectionStore.getState().actions.setSelectAll(true),
                selectedCount,
                pageSelectedCount,
                pageSize: table.pagination.state.pageSize,
                pageIndex: table.pagination.state.pageIndex,
                totalCount,
                hasNextPage: false,
                isApproximate: false,
              }}
              onClearSelection={() =>
                table.selectionStore.getState().actions.clearSelection()
              }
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

function ConnectedServerConnectDialog({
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
  const userCredential = useGatewayMcpUserCredentialControl({
    organizationId,
    server,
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
      userCredential={userCredential}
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
      error: query.error?.message ?? "Could not load MCP servers.",
    };
  }
  if (query.isPending || !query.data) return { status: "loading" };
  return { status: "success", data: query.data.servers };
}
