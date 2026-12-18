import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  ConnectedGatewayMcpVirtualServerToolPickerDialog,
  type ToolPickerDialogState,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/components/GatewayMcpVirtualServerToolPickerDialog/ConnectedGatewayMcpVirtualServerToolPickerDialog";
import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import {
  GatewayMcpVirtualSourcesTable,
  type GatewayMcpVirtualSourceTableRow,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualSourcesTable/GatewayMcpVirtualSourcesTable";
import { GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type {
  GatewayMcpSelectableSourceRow,
  GatewayMcpVirtualServerSourceRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { api } from "@/src/utils/api";

function toSelectableSource(
  source: GatewayMcpVirtualServerSourceRow,
): GatewayMcpSelectableSourceRow {
  return {
    id: source.serverId,
    name: source.serverName,
    authType: source.authType,
    hasSharedCredential: source.hasSharedCredential,
    hasUserCredential: source.hasUserCredential,
    userCredentialDisplayKey: source.userCredentialDisplayKey,
    userCredentialExpiresAt: source.userCredentialExpiresAt,
  };
}

function toVirtualSourceRow(
  server: GatewayMcpSelectableSourceRow,
  tools: string[],
): GatewayMcpVirtualServerSourceRow {
  return {
    serverId: server.id,
    serverName: server.name,
    authType: server.authType,
    hasSharedCredential: server.hasSharedCredential,
    hasUserCredential: server.hasUserCredential,
    userCredentialDisplayKey: server.userCredentialDisplayKey,
    userCredentialExpiresAt: server.userCredentialExpiresAt,
    tools,
  };
}

export function ConnectedGatewayMcpVirtualSourcesTable({
  tableName,
  showSearch = false,
  description,
  organizationId,
  sources,
  canEdit,
  addButtonVariant = "primary",
  isUpdating = false,
  limitAccessHref,
  onChangeSources,
}: {
  tableName: string;
  showSearch?: boolean;
  description?: string;
  organizationId: string;
  sources: readonly GatewayMcpVirtualServerSourceRow[];
  canEdit: boolean;
  addButtonVariant?: "primary" | "secondary";
  isUpdating?: boolean;
  limitAccessHref?: string;
  onChangeSources: (
    next: GatewayMcpVirtualServerSourceRow[],
  ) => Promise<void> | void;
}) {
  const selectableQuery = api.aiGateway.mcp.list.useQuery(
    {
      orgId: organizationId,
      type: "REMOTE",
      page: 0,
      limit: GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
    },
    {
      enabled: Boolean(organizationId) && canEdit,
    },
  );

  const allServers = selectableQuery.data?.servers ?? [];
  const serverById = new Map(allServers.map((server) => [server.id, server]));
  const selectedIds = new Set(sources.map((source) => source.serverId));
  const availableServers = allServers.filter(
    (server) => !selectedIds.has(server.id),
  );

  const tableRows: GatewayMcpVirtualSourceTableRow[] = sources.map((source) => {
    const live = serverById.get(source.serverId);
    const effective = live ? toVirtualSourceRow(live, source.tools) : source;
    return {
      serverId: effective.serverId,
      serverName: effective.serverName,
      tools: effective.tools,
      authState: getVirtualServerSourceAuthState(effective),
    };
  });

  return (
    <DialogController<ToolPickerDialogState>
      renderDialog={({ state, closeDialog }) => (
        <ConnectedGatewayMcpVirtualServerToolPickerDialog
          organizationId={organizationId}
          mode={state.mode}
          server={state.server}
          initialSelectedTools={
            sources.find((s) => s.serverId === state.server.id)?.tools ?? []
          }
          isSubmitting={isUpdating}
          onConfirm={(server, tools) => {
            const updatedRow = toVirtualSourceRow(server, tools);
            const next = sources.some((s) => s.serverId === server.id)
              ? sources.map((s) => (s.serverId === server.id ? updatedRow : s))
              : [...sources, updatedRow];
            Promise.resolve(onChangeSources(next))
              .then(closeDialog)
              .catch(() => {});
          }}
        />
      )}
    >
      {({ openDialog }) => (
        <GatewayMcpVirtualSourcesTable
          tableName={tableName}
          showSearch={showSearch}
          description={description}
          sources={tableRows}
          availableServers={availableServers}
          totalSelectableCount={selectableQuery.data?.totalCount ?? 0}
          isLoadingServers={selectableQuery.isPending && canEdit}
          serversError={
            selectableQuery.isError
              ? {
                  onRetry: () => {
                    selectableQuery.refetch().catch(() => {});
                  },
                  isRetrying: selectableQuery.isRefetching,
                }
              : undefined
          }
          canEdit={canEdit}
          addButtonVariant={addButtonVariant}
          isUpdating={isUpdating}
          limitAccessHref={limitAccessHref}
          onSelectServerToAdd={(server) => openDialog({ mode: "add", server })}
          onEditTools={(serverId) => {
            const live = serverById.get(serverId);
            const existing = sources.find((s) => s.serverId === serverId);
            const server =
              live ?? (existing ? toSelectableSource(existing) : null);
            if (server) openDialog({ mode: "edit", server });
          }}
          onRemoveServer={(serverId) => {
            const next = sources.filter((s) => s.serverId !== serverId);
            Promise.resolve(onChangeSources(next)).catch(() => {});
          }}
        />
      )}
    </DialogController>
  );
}
