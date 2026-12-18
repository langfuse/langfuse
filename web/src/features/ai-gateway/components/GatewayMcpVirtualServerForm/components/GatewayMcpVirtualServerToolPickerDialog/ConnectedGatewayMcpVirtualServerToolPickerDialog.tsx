import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { useGatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { api } from "@/src/utils/api";
import { GatewayMcpVirtualServerToolPickerDialog } from "./GatewayMcpVirtualServerToolPickerDialog";

export type ToolPickerDialogState = {
  mode: "add" | "edit";
  serverId: string;
};

export type ConnectedGatewayMcpVirtualServerToolPickerDialogProps = {
  organizationId: string;
  mode: "add" | "edit";
  server: GatewayMcpSelectableSourceRow;
  initialSelectedTools: readonly string[];
  isSubmitting?: boolean;
  onConfirm: (server: GatewayMcpSelectableSourceRow, tools: string[]) => void;
  onToolsCountLoaded?: (serverId: string, count: number) => void;
};

export function ConnectedGatewayMcpVirtualServerToolPickerDialog({
  organizationId,
  mode,
  server,
  initialSelectedTools,
  isSubmitting = false,
  onConfirm,
  onToolsCountLoaded,
}: ConnectedGatewayMcpVirtualServerToolPickerDialogProps) {
  // Subscribe to the live source server so saving an API key or completing OAuth
  // in a new tab immediately updates authState and enables tool loading.
  const liveServerQuery = api.aiGateway.mcp.getById.useQuery(
    { orgId: organizationId, id: server.id },
    {
      enabled: Boolean(organizationId && server.id),
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );
  const live = liveServerQuery.data?.server;
  const effectiveServer: GatewayMcpSelectableSourceRow = live
    ? {
        id: live.id,
        name: live.name,
        authType: live.authType,
        hasSharedCredential: live.hasSharedCredential,
        hasUserCredential: live.hasUserCredential,
        userCredentialDisplayKey: live.userCredentialDisplayKey,
        userCredentialExpiresAt: live.userCredentialExpiresAt,
        cachedToolCount: server.cachedToolCount,
      }
    : server;

  const authState = getVirtualServerSourceAuthState(effectiveServer);

  const toolsQuery = api.aiGateway.mcp.listTools.useQuery(
    { orgId: organizationId, id: effectiveServer.id },
    {
      enabled: authState === "ready",
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const userCredential = useGatewayMcpUserCredentialControl({
    organizationId,
    server: effectiveServer,
    openOAuthInNewTab: true,
  });

  const syncToolCount = () => {
    if (toolsQuery.data && !toolsQuery.data.error) {
      onToolsCountLoaded?.(effectiveServer.id, toolsQuery.data.tools.length);
    }
  };

  return (
    <GatewayMcpVirtualServerToolPickerDialog
      key={`${mode}-${effectiveServer.id}`}
      mode={mode}
      server={effectiveServer}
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
      initialSelectedTools={initialSelectedTools}
      isSubmitting={isSubmitting}
      settingsHref={buildGatewayMcpServerPath(
        organizationId,
        effectiveServer.id,
        {
          tab: GATEWAY_MCP_DETAIL_TABS.settings,
        },
      )}
      userCredential={userCredential}
      onConfirm={(tools) => {
        syncToolCount();
        onConfirm(effectiveServer, tools);
      }}
    />
  );
}
