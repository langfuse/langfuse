import { useState } from "react";
import { useStore } from "zustand";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import type { PaginationBarState } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createTableSelectionStore } from "@/src/components/table/table-selection-store";
import { GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import {
  GatewayMcpUserCredentialsTab,
  type GatewayMcpUserCredentialRevokeTarget,
} from "./GatewayMcpUserCredentialsTab";

const PAGE_SIZE_OPTIONS = [10, 20, 50];
const DEFAULT_PAGE_SIZE = 20;

export type ConnectedGatewayMcpUserCredentialsTabProps = {
  organizationId: string;
  serverId: string;
};

export function ConnectedGatewayMcpUserCredentialsTab({
  organizationId,
  serverId,
}: ConnectedGatewayMcpUserCredentialsTabProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [pagination, setPagination] = useState<PaginationBarState>({
    pageIndex: 0,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const [selectionStore] = useState(createTableSelectionStore);

  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const query = api.aiGateway.mcp.listUserCredentials.useQuery(
    {
      orgId: organizationId,
      id: serverId,
      searchQuery: searchQuery.trim() || undefined,
      page: pagination.pageIndex,
      limit: pagination.pageSize,
    },
    {
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );
  const revokeMutation = api.aiGateway.mcp.revokeUserCredentials.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-credentials"),
  });

  const rows = query.data?.credentials;
  const totalCount = query.data?.totalCount ?? null;
  const rowSelection = useStore(selectionStore, (state) => state.rowSelection);
  const selectedRows = (rows ?? []).filter((row) =>
    Boolean(rowSelection[row.id]),
  );

  const { selectActionColumn } =
    TableSelectionManager<GatewayMcpUserCredentialRow>({
      projectId: "",
      tableName: "gateway-mcp-user-credentials",
      setSelectedRows: selectionStore.getState().actions.setRowSelection,
      setSelectAll: selectionStore.getState().actions.setSelectAll,
      selectionStore,
    });

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
    selectionStore.getState().actions.clearSelection();
  };

  const handlePaginationChange = (next: PaginationBarState) => {
    setPagination(next);
    selectionStore.getState().actions.clearSelection();
  };

  const handleConfirmRevoke = async (
    target: GatewayMcpUserCredentialRevokeTarget,
  ) => {
    let anySucceeded = false;
    try {
      for (
        let offset = 0;
        offset < target.userIds.length;
        offset += GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE
      ) {
        const batch = target.userIds.slice(
          offset,
          offset + GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE,
        );
        await revokeMutation.mutateAsync({
          orgId: organizationId,
          id: serverId,
          userIds: batch,
        });
        anySucceeded = true;
      }
      selectionStore.getState().actions.clearSelection();
      if (totalCount !== null) {
        const remaining = Math.max(0, totalCount - target.userIds.length);
        const maxPage = Math.max(
          0,
          Math.ceil(remaining / pagination.pageSize) - 1,
        );
        if (pagination.pageIndex > maxPage) {
          setPagination((current) => ({ ...current, pageIndex: maxPage }));
        }
      }
      await invalidateMcpServers({ updatedServerId: serverId });
    } catch (error) {
      if (anySucceeded) {
        selectionStore.getState().actions.clearSelection();
        await invalidateMcpServers({ updatedServerId: serverId });
      }
      reportNonTrpcError(error, "ai-gateway-mcp-credentials");
      throw error;
    }
  };

  const handleDismissError = () => {
    if (revokeMutation.status !== "idle") revokeMutation.reset();
  };

  const tableData = toAsyncTableData(query);

  return (
    <ConfirmationDialogController<GatewayMcpUserCredentialRevokeTarget>
      title={(target) =>
        target.userIds.length === 1
          ? `Revoke credential for ${target.label}`
          : `Revoke ${target.userIds.length} user credentials`
      }
      text={(target) =>
        target.userIds.length === 1
          ? `Revoking deletes the stored API key for ${target.label}. They will have to add it again before their next call.`
          : `Revoking deletes the stored API keys for ${target.userIds.length} selected users. They will each have to add their key again before their next call.`
      }
      confirmLabel="Revoke"
      variant="destructive"
      noCapture
      loading={revokeMutation.isPending}
      error={
        revokeMutation.isError
          ? (revokeMutation.error?.message ?? "Could not revoke credential.")
          : undefined
      }
      onConfirm={handleConfirmRevoke}
      onAfterDismiss={handleDismissError}
    >
      {({ openDialog }) => (
        <GatewayMcpUserCredentialsTab
          data={tableData}
          search={{ value: searchQuery, onChange: handleSearchChange }}
          pagination={{
            mode: "offset",
            totalCount,
            state: pagination,
            onChange: handlePaginationChange,
            pageSizeOptions: PAGE_SIZE_OPTIONS,
          }}
          selectColumn={{ ...selectActionColumn, enableResizing: false }}
          selectedCount={selectedRows.length}
          isRevoking={revokeMutation.isPending}
          onRequestRevokeRow={(row) =>
            openDialog({
              userIds: [row.userId],
              label: row.user.name ?? row.user.email ?? "this user",
            })
          }
          onRequestBulkRevoke={() => {
            const singleRow =
              selectedRows.length === 1 ? selectedRows[0] : undefined;
            openDialog({
              userIds: selectedRows.map((row) => row.userId),
              label: singleRow
                ? (singleRow.user.name ?? singleRow.user.email ?? "this user")
                : `${selectedRows.length} users`,
            });
          }}
        />
      )}
    </ConfirmationDialogController>
  );
}

function toAsyncTableData(query: {
  isError: boolean;
  error: { message: string } | null;
  isPending: boolean;
  data?: { credentials: GatewayMcpUserCredentialRow[] };
}): AsyncTableData<GatewayMcpUserCredentialRow[]> {
  if (query.isError) {
    return {
      status: "error",
      error: query.error?.message ?? "Could not load user credentials.",
    };
  }
  if (query.isPending || !query.data) {
    return { status: "loading" };
  }
  return { status: "success", data: query.data.credentials };
}
