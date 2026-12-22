import type { GatewayMcpToolsResult } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { GatewayMcpServerToolsTab } from "./GatewayMcpServerToolsTab";

export type ConnectedGatewayMcpServerToolsTabProps = {
  organizationId: string;
  serverId: string;
  isLoading: boolean;
  data?: GatewayMcpToolsResult;
  queryError: string | null;
  isToolsCapabilityDisabled: boolean;
  canManage: boolean;
  accessPoliciesHref?: string;
  requiredAuthMode?: "oauth" | "api_key" | null;
};

export function ConnectedGatewayMcpServerToolsTab({
  organizationId,
  serverId,
  isLoading,
  data,
  queryError,
  isToolsCapabilityDisabled,
  canManage,
  accessPoliciesHref,
  requiredAuthMode = null,
}: ConnectedGatewayMcpServerToolsTabProps) {
  const utils = api.useUtils();
  const refreshMutation = api.aiGateway.mcp.refreshTools.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const handleRefresh = async () => {
    try {
      const refreshed = await refreshMutation.mutateAsync({
        orgId: organizationId,
        id: serverId,
      });
      utils.aiGateway.mcp.listTools.setData(
        { orgId: organizationId, id: serverId },
        refreshed,
      );
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
    }
  };

  const error = refreshMutation.isError
    ? (refreshMutation.error?.message ?? "Could not refresh tools.")
    : (data?.error ?? queryError);

  return (
    <GatewayMcpServerToolsTab
      isLoading={isLoading}
      tools={data?.tools ?? []}
      error={error}
      isToolsCapabilityDisabled={isToolsCapabilityDisabled}
      canManage={canManage}
      accessPoliciesHref={accessPoliciesHref}
      requiredAuthMode={requiredAuthMode}
      isRefreshing={refreshMutation.isPending}
      onRefresh={handleRefresh}
    />
  );
}
