import type { GatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpOAuthAuthorizeUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpOAuthAuthorizeUrl";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export function useGatewayMcpUserCredentialControl({
  organizationId,
  server,
  oauthStatusNotice,
  onAfterDelete,
}: {
  organizationId: string;
  server: GatewayMcpServerRow | null;
  oauthStatusNotice?: {
    type: "success" | "error";
    message: string;
  } | null;
  onAfterDelete?: () => void;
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

  if (
    !server ||
    (server.authType !== "API_KEY_USER" && server.authType !== "OAUTH_USER")
  ) {
    return undefined;
  }

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync({
        orgId: organizationId,
        id: server.id,
      });
      await invalidateMcpServers({ updatedServerId: server.id });
      onAfterDelete?.();
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-credentials");
      throw error;
    }
  };

  if (server.authType === "OAUTH_USER") {
    const deleteError = deleteMutation.isError
      ? (deleteMutation.error?.message ?? "Could not disconnect OAuth.")
      : null;
    return {
      mode: "oauth",
      hasCredential: server.hasUserCredential,
      expiresAt: server.userCredentialExpiresAt,
      authorizeHref: buildGatewayMcpOAuthAuthorizeUrl({
        organizationId,
        serverId: server.id,
        tab: GATEWAY_MCP_DETAIL_TABS.connect,
      }),
      isDeleting: deleteMutation.isPending,
      errorMessage:
        deleteError ??
        (oauthStatusNotice?.type === "error"
          ? oauthStatusNotice.message
          : null),
      successMessage:
        !deleteError &&
        server.hasUserCredential &&
        oauthStatusNotice?.type === "success"
          ? oauthStatusNotice.message
          : null,
      onDelete: handleDelete,
    };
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

  let errorMessage: string | null = null;
  if (setMutation.isError) {
    errorMessage = setMutation.error?.message ?? "Could not save API key.";
  } else if (deleteMutation.isError) {
    errorMessage = deleteMutation.error?.message ?? "Could not remove API key.";
  }

  return {
    mode: "api_key",
    hasCredential: server.hasUserCredential,
    displaySecretKey: server.userCredentialDisplayKey,
    isSaving: setMutation.isPending,
    isDeleting: deleteMutation.isPending,
    errorMessage,
    onSave: handleSave,
    onDelete: handleDelete,
  };
}
