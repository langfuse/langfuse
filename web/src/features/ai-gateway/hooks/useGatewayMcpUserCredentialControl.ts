import { formatGatewayMcpAuthHeaderPreview } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/formatGatewayMcpAuthHeaderPreview";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export function useGatewayMcpUserCredentialControl({
  organizationId,
  server,
}: {
  organizationId: string;
  server: GatewayMcpServerRow | null;
}): GatewayMcpUserCredentialControl | undefined {
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const setMutation = api.aiGateway.mcp.setUserCredential.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-credentials"),
  });
  const deleteMutation = api.aiGateway.mcp.deleteUserCredential.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-credentials"),
  });

  if (!server || server.authType !== "API_KEY_USER") {
    return undefined;
  }

  const handleSave = async (apiKey: string) => {
    try {
      await setMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
        apiKey,
      });
      await invalidateMcpServers({ updatedServerId: server.id });
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-credentials");
      throw error;
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
      });
      await invalidateMcpServers({ updatedServerId: server.id });
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-credentials");
      throw error;
    }
  };

  let errorMessage: string | null = null;
  if (setMutation.isError) {
    errorMessage = setMutation.error?.message ?? "Could not save API key.";
  } else if (deleteMutation.isError) {
    errorMessage = deleteMutation.error?.message ?? "Could not remove API key.";
  }

  return {
    headerPreview: formatGatewayMcpAuthHeaderPreview({
      headerName: server.authHeaderName,
      headerPrefix: server.authHeaderPrefix,
    }),
    hasCredential: server.hasUserCredential,
    isSaving: setMutation.isPending,
    isDeleting: deleteMutation.isPending,
    errorMessage,
    onSave: handleSave,
    onDelete: handleDelete,
  };
}
