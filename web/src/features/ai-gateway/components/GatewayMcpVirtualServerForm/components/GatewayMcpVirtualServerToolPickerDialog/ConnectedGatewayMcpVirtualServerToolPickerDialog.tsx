import { getVirtualServerSourceAuthState } from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { useGatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/hooks/useGatewayMcpUserCredentialControl";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { api } from "@/src/utils/api";
import { GatewayMcpVirtualServerToolPickerDialog } from "./GatewayMcpVirtualServerToolPickerDialog";

export type ToolPickerDialogState = {
  mode: "add" | "edit";
  server: GatewayMcpSelectableSourceRow;
};

export type ConnectedGatewayMcpVirtualServerToolPickerDialogProps = {
  organizationId: string;
  state: ToolPickerDialogState;
  initialSelectedTools: readonly string[];
  isSubmitting?: boolean;
  onConfirm: (server: GatewayMcpSelectableSourceRow, tools: string[]) => void;
  onToolsCountLoaded?: (serverId: string, count: number) => void;
  onClose: () => void;
};

export function ConnectedGatewayMcpVirtualServerToolPickerDialog({
  organizationId,
  state,
  initialSelectedTools,
  isSubmitting = false,
  onConfirm,
  onToolsCountLoaded,
  onClose,
}: ConnectedGatewayMcpVirtualServerToolPickerDialogProps) {
  const { server, mode } = state;
  const authState = getVirtualServerSourceAuthState(server);

  const toolsQuery = api.aiGateway.mcp.listTools.useQuery(
    { orgId: organizationId, id: server.id },
    {
      enabled: authState === "ready",
      retry: false,
      meta: { silentHttpCodes: [404] },
    },
  );

  const userCredential = useGatewayMcpUserCredentialControl({
    organizationId,
    server,
    openOAuthInNewTab: true,
  });

  const syncToolCount = () => {
    if (toolsQuery.data && !toolsQuery.data.error) {
      onToolsCountLoaded?.(server.id, toolsQuery.data.tools.length);
    }
  };

  return (
    <GatewayMcpVirtualServerToolPickerDialog
      key={`${mode}-${server.id}`}
      mode={mode}
      server={server}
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
      settingsHref={buildGatewayMcpServerPath(organizationId, server.id, {
        tab: GATEWAY_MCP_DETAIL_TABS.settings,
      })}
      userCredential={userCredential}
      onCancel={() => {
        syncToolCount();
        onClose();
      }}
      onConfirm={(tools) => {
        syncToolCount();
        onConfirm(server, tools);
      }}
    />
  );
}
