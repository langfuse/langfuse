import { useState } from "react";

import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { useGatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { api } from "@/src/utils/api";
import { GatewayMcpVirtualServerToolPickerDialog } from "./GatewayMcpVirtualServerToolPickerDialog";

export type ToolPickerDialogState =
  | { step: "add-server" }
  | { step: "choose-tools"; serverId: string; canGoBack: boolean };

export type ConnectedGatewayMcpVirtualServerToolPickerDialogProps = {
  organizationId: string;
  initialState: ToolPickerDialogState;
  availableServers: readonly GatewayMcpSelectableSourceRow[];
  allServersById: ReadonlyMap<string, GatewayMcpSelectableSourceRow>;
  isLoadingServers: boolean;
  selectedToolsByServerId: ReadonlyMap<string, readonly string[]>;
  oauthReturnPath: string;
  onBeforeOAuthRedirect?: () => void;
  onAddServer: (server: GatewayMcpSelectableSourceRow) => void;
  onSetToolsForServer: (serverId: string, tools: string[]) => void;
  onToolsCountLoaded?: (serverId: string, count: number) => void;
  onClose: () => void;
};

export function ConnectedGatewayMcpVirtualServerToolPickerDialog({
  organizationId,
  initialState,
  availableServers,
  allServersById,
  isLoadingServers,
  selectedToolsByServerId,
  oauthReturnPath,
  onBeforeOAuthRedirect,
  onAddServer,
  onSetToolsForServer,
  onToolsCountLoaded,
  onClose,
}: ConnectedGatewayMcpVirtualServerToolPickerDialogProps) {
  const [dialogState, setDialogState] =
    useState<ToolPickerDialogState>(initialState);

  const activeServer =
    dialogState.step === "choose-tools"
      ? (allServersById.get(dialogState.serverId) ?? null)
      : null;

  const authState = activeServer
    ? getVirtualServerSourceAuthState(activeServer)
    : "ready";

  const toolsQuery = api.aiGateway.mcp.listTools.useQuery(
    { orgId: organizationId, id: activeServer?.id ?? "" },
    {
      enabled: Boolean(activeServer) && authState === "ready",
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const baseCredentialControl = useGatewayMcpUserCredentialControl({
    organizationId,
    server: activeServer,
    returnPath: oauthReturnPath,
  });

  const userCredential =
    baseCredentialControl?.mode === "oauth"
      ? {
          ...baseCredentialControl,
          onAuthorize: async () => {
            onBeforeOAuthRedirect?.();
            await baseCredentialControl.onAuthorize();
          },
        }
      : baseCredentialControl;

  if (dialogState.step === "add-server" || !activeServer) {
    return (
      <GatewayMcpVirtualServerToolPickerDialog
        step="add-server"
        availableServers={availableServers}
        isLoadingServers={isLoadingServers}
        onSelectServer={(server) => {
          onAddServer(server);
          setDialogState({
            step: "choose-tools",
            serverId: server.id,
            canGoBack: true,
          });
        }}
      />
    );
  }

  const syncToolCount = () => {
    if (toolsQuery.data && !toolsQuery.data.error) {
      onToolsCountLoaded?.(activeServer.id, toolsQuery.data.tools.length);
    }
  };

  return (
    <GatewayMcpVirtualServerToolPickerDialog
      key={activeServer.id}
      step="choose-tools"
      server={activeServer}
      canGoBack={dialogState.canGoBack}
      tools={toolsQuery.data?.tools ?? []}
      isLoadingTools={
        authState === "ready" &&
        (toolsQuery.isPending || (toolsQuery.isFetching && !toolsQuery.data))
      }
      toolsError={
        toolsQuery.isError
          ? (toolsQuery.error?.message ?? "Could not load tools.")
          : (toolsQuery.data?.error ?? null)
      }
      selectedTools={selectedToolsByServerId.get(activeServer.id) ?? []}
      settingsHref={buildGatewayMcpServerPath(organizationId, activeServer.id, {
        tab: GATEWAY_MCP_DETAIL_TABS.settings,
      })}
      userCredential={userCredential}
      onBack={() => {
        syncToolCount();
        setDialogState({ step: "add-server" });
      }}
      onChangeSelectedTools={(tools) =>
        onSetToolsForServer(activeServer.id, tools)
      }
      onDone={() => {
        syncToolCount();
        onClose();
      }}
    />
  );
}
