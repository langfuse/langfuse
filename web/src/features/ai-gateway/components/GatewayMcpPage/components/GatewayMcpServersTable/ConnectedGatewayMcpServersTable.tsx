import { useRouter } from "next/router";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { GatewayMcpConnectDialog } from "@/src/features/ai-gateway/components/GatewayMcpConnectDialog/GatewayMcpConnectDialog";
import { GatewayMcpServersTable } from "@/src/features/ai-gateway/components/GatewayMcpPage/components/GatewayMcpServersTable/GatewayMcpServersTable";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { useCreateGatewayMcpKey } from "@/src/features/ai-gateway/hooks/useCreateGatewayMcpKey";
import type { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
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
  table: ReturnType<typeof useGatewayMcpServersTableState>;
};

export function ConnectedGatewayMcpServersTable({
  organizationId,
  canManage,
  table,
}: ConnectedGatewayMcpServersTableProps) {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const keyCreator = useCreateGatewayMcpKey(organizationId);
  const deleteMutation = api.aiGateway.mcp.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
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
      await deleteMutation.mutateAsync({
        orgId: organizationId,
        id: row.id,
      });
      table.clampPageAfterDelete(1);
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
      onDismiss={keyCreator.reset}
      renderDialog={({ state: server }) => (
        <GatewayMcpConnectDialog
          serverName={server.name}
          endpointUrl={buildGatewayMcpEndpointUrl(
            resolvedGatewayBaseUrl,
            server.name,
          )}
          manageApiKeysHref={buildGatewayPagePath(
            organizationId,
            GATEWAY_PAGE_SLUGS.apiKeys,
          )}
          canCreateKey={keyCreator.canCreateKey}
          createdKey={keyCreator.createdKey}
          isCreatingKey={keyCreator.isCreatingKey}
          createKeyError={keyCreator.createKeyError}
          onCreateKey={keyCreator.createKey}
        />
      )}
    >
      {({ openDialog: openConnectDialog }) => (
        <ConfirmationDialogController<GatewayMcpServerRow>
          title={(server) => `Delete ${server.name}`}
          text={(server) =>
            `Delete the "${server.name}" MCP server? Clients pointed at its gateway endpoint will immediately fail until a server with the same name is recreated.`
          }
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
              data={tableData}
              search={table.search}
              pagination={{
                mode: "offset",
                totalCount: table.servers.data?.totalCount ?? null,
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

function toAsyncTableData(
  query: ReturnType<typeof useGatewayMcpServersTableState>["servers"],
): AsyncTableData<GatewayMcpServerRow[]> {
  if (query.isError) {
    return {
      status: "error",
      error: query.error.message,
    };
  }
  if (query.isPending) {
    return { status: "loading" };
  }
  return {
    status: "success",
    data: query.data.servers,
  };
}
