import { useState } from "react";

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
import { GATEWAY_MCP_VIRTUAL_SELECTABLE_SOURCES_DEFAULT_LIMIT } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type {
  GatewayMcpAuthType,
  GatewayMcpSelectableSourceRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { useDebounce } from "@/src/hooks/useDebounce";
import { api } from "@/src/utils/api";

type VirtualSourceEntry = {
  serverId: string;
  serverName: string;
  tools: string[];
  authType?: GatewayMcpAuthType;
  hasSharedCredential?: boolean;
  hasUserCredential?: boolean;
  userCredentialDisplayKey?: string | null;
};

export type ConnectedGatewayMcpVirtualSourcesTableProps = {
  tableName: string;
  layout?: "embedded" | "page";
  organizationId: string;
  sources: readonly VirtualSourceEntry[];
  /** Optional static servers override used by Storybook stories. */
  staticSelectableServers?: readonly GatewayMcpSelectableSourceRow[];
  canEdit: boolean;
  canRemoveLastSource?: boolean;
  isUpdating?: boolean;
  limitAccessHref?: string;
  onChangeSources: (
    next: Array<{ serverId: string; serverName: string; tools: string[] }>,
  ) => Promise<void> | void;
};

export function ConnectedGatewayMcpVirtualSourcesTable({
  tableName,
  layout,
  organizationId,
  sources,
  staticSelectableServers,
  canEdit,
  canRemoveLastSource = true,
  isUpdating = false,
  limitAccessHref,
  onChangeSources,
}: ConnectedGatewayMcpVirtualSourcesTableProps) {
  const [toolCounts, setToolCounts] = useState<Record<string, number>>({});
  const [pickedServersById, setPickedServersById] = useState<
    Record<string, GatewayMcpSelectableSourceRow>
  >({});
  const [serverSearchQuery, setServerSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const scheduleSearch = useDebounce(setDebouncedSearch, 200, false);

  const excludeIds = sources.map((s) => s.serverId);
  const selectableQuery = api.aiGateway.mcp.listSelectableSources.useQuery(
    {
      orgId: organizationId,
      searchQuery: debouncedSearch.trim() || undefined,
      excludeIds: excludeIds.length > 0 ? excludeIds : undefined,
      limit: GATEWAY_MCP_VIRTUAL_SELECTABLE_SOURCES_DEFAULT_LIMIT,
    },
    {
      enabled:
        Boolean(organizationId) &&
        canEdit &&
        staticSelectableServers === undefined,
      placeholderData: (previous) => previous,
    },
  );

  const availableServers =
    staticSelectableServers !== undefined
      ? staticSelectableServers.filter(
          (s) =>
            !excludeIds.includes(s.id) &&
            (!serverSearchQuery.trim() ||
              s.name
                .toLowerCase()
                .includes(serverSearchQuery.trim().toLowerCase())),
        )
      : (selectableQuery.data?.servers ?? []);
  const totalSelectableCount =
    staticSelectableServers !== undefined
      ? staticSelectableServers.length
      : (selectableQuery.data?.totalCount ?? 0);

  const availableById = new Map(availableServers.map((s) => [s.id, s]));

  const tableRows: GatewayMcpVirtualSourceTableRow[] = sources.map((source) => {
    const known =
      availableById.get(source.serverId) ?? pickedServersById[source.serverId];
    const authState = getVirtualServerSourceAuthState({
      authType: source.authType ?? known?.authType ?? "NONE",
      hasSharedCredential:
        source.hasSharedCredential ?? known?.hasSharedCredential ?? false,
      hasUserCredential:
        source.hasUserCredential ?? known?.hasUserCredential ?? false,
    });
    return {
      serverId: source.serverId,
      serverName: known?.name ?? source.serverName,
      tools: source.tools,
      totalToolCount:
        toolCounts[source.serverId] ?? known?.cachedToolCount ?? null,
      authState,
    };
  });

  const resolveSelectable = (
    serverId: string,
  ): GatewayMcpSelectableSourceRow | null => {
    const live = availableById.get(serverId) ?? pickedServersById[serverId];
    if (live) return live;
    const existing = sources.find((s) => s.serverId === serverId);
    if (!existing) return null;
    return {
      id: existing.serverId,
      name: existing.serverName,
      authType: existing.authType ?? "NONE",
      hasSharedCredential: existing.hasSharedCredential ?? false,
      hasUserCredential: existing.hasUserCredential ?? false,
      userCredentialDisplayKey: existing.userCredentialDisplayKey ?? null,
      userCredentialExpiresAt: null,
      cachedToolCount: null,
    };
  };

  const handleServerSearchChange = (value: string) => {
    setServerSearchQuery(value);
    if (!value.trim()) {
      scheduleSearch.cancel();
      setDebouncedSearch("");
    } else {
      scheduleSearch(value);
    }
  };

  return (
    <DialogController<ToolPickerDialogState>
      renderDialog={({ state, closeDialog }) => {
        const targetServer = resolveSelectable(state.serverId);
        if (!targetServer) return null;
        const existingTools =
          sources.find((s) => s.serverId === state.serverId)?.tools ?? [];
        return (
          <ConnectedGatewayMcpVirtualServerToolPickerDialog
            organizationId={organizationId}
            mode={state.mode}
            server={targetServer}
            initialSelectedTools={existingTools}
            isSubmitting={isUpdating}
            onConfirm={(server, tools) => {
              const base = sources.map(
                ({ serverId, serverName, tools: t }) => ({
                  serverId,
                  serverName,
                  tools: t,
                }),
              );
              const next = base.some((s) => s.serverId === server.id)
                ? base.map((s) =>
                    s.serverId === server.id ? { ...s, tools } : s,
                  )
                : [
                    ...base,
                    { serverId: server.id, serverName: server.name, tools },
                  ];
              Promise.resolve(onChangeSources(next))
                .then(closeDialog)
                .catch(() => {});
            }}
            onToolsCountLoaded={(id, count) =>
              setToolCounts((prev) =>
                prev[id] === count ? prev : { ...prev, [id]: count },
              )
            }
          />
        );
      }}
    >
      {({ openDialog }) => (
        <GatewayMcpVirtualSourcesTable
          tableName={tableName}
          layout={layout}
          sources={tableRows}
          availableServers={availableServers}
          totalSelectableCount={totalSelectableCount}
          isLoadingServers={
            staticSelectableServers === undefined && selectableQuery.isFetching
          }
          serverSearchQuery={serverSearchQuery}
          onServerSearchChange={handleServerSearchChange}
          canEdit={canEdit}
          canRemoveLastSource={canRemoveLastSource}
          isUpdating={isUpdating}
          limitAccessHref={limitAccessHref}
          onSelectServerToAdd={(server) => {
            setPickedServersById((prev) => ({ ...prev, [server.id]: server }));
            openDialog({ mode: "add", serverId: server.id });
          }}
          onEditTools={(serverId) => openDialog({ mode: "edit", serverId })}
          onRemoveServer={(serverId) => {
            const next = sources
              .filter((s) => s.serverId !== serverId)
              .map(({ serverId: id, serverName, tools }) => ({
                serverId: id,
                serverName,
                tools,
              }));
            if (!canRemoveLastSource && next.length === 0) return;
            Promise.resolve(onChangeSources(next)).catch(() => {});
          }}
        />
      )}
    </DialogController>
  );
}
