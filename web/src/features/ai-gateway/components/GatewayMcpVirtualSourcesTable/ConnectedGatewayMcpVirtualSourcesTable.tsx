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
import type {
  GatewayMcpAuthType,
  GatewayMcpSelectableSourceRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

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
  selectableServers: readonly GatewayMcpSelectableSourceRow[];
  isLoadingServers?: boolean;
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
  selectableServers,
  isLoadingServers = false,
  canEdit,
  canRemoveLastSource = true,
  isUpdating = false,
  limitAccessHref,
  onChangeSources,
}: ConnectedGatewayMcpVirtualSourcesTableProps) {
  const [toolCounts, setToolCounts] = useState<Record<string, number>>({});

  const selectableById = new Map(selectableServers.map((s) => [s.id, s]));
  const addedIds = new Set(sources.map((s) => s.serverId));
  const availableServers = selectableServers.filter((s) => !addedIds.has(s.id));

  const tableRows: GatewayMcpVirtualSourceTableRow[] = sources.map((source) => {
    const live = selectableById.get(source.serverId);
    const authState = getVirtualServerSourceAuthState({
      authType: live?.authType ?? source.authType ?? "NONE",
      hasSharedCredential:
        live?.hasSharedCredential ?? source.hasSharedCredential ?? false,
      hasUserCredential:
        live?.hasUserCredential ?? source.hasUserCredential ?? false,
    });
    return {
      serverId: source.serverId,
      serverName: live?.name ?? source.serverName,
      tools: source.tools,
      totalToolCount:
        toolCounts[source.serverId] ?? live?.cachedToolCount ?? null,
      authState,
    };
  });

  const resolveSelectable = (
    serverId: string,
  ): GatewayMcpSelectableSourceRow | null => {
    const live = selectableById.get(serverId);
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

  return (
    <DialogController<ToolPickerDialogState>
      renderDialog={({ state, closeDialog }) => {
        const liveServer = resolveSelectable(state.serverId);
        if (!liveServer) return null;
        const existingTools =
          sources.find((s) => s.serverId === state.serverId)?.tools ?? [];
        return (
          <ConnectedGatewayMcpVirtualServerToolPickerDialog
            organizationId={organizationId}
            mode={state.mode}
            server={liveServer}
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
          totalSelectableCount={selectableServers.length}
          isLoadingServers={isLoadingServers}
          canEdit={canEdit}
          canRemoveLastSource={canRemoveLastSource}
          isUpdating={isUpdating}
          limitAccessHref={limitAccessHref}
          onSelectServerToAdd={(server) =>
            openDialog({ mode: "add", serverId: server.id })
          }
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
