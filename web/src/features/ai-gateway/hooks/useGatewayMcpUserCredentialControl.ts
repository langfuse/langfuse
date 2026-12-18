import { useRouter } from "next/router";
import { useState } from "react";

import type { GatewayMcpUserCredentialControl } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { startGatewayMcpOAuth } from "@/src/features/ai-gateway/fns/gatewayUrls/startGatewayMcpOAuth";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { stripBasePath } from "@/src/utils/redirect";

export type GatewayMcpUserCredentialServerInput = Pick<
  GatewayMcpServerRow,
  "id" | "authType" | "hasUserCredential" | "userCredentialDisplayKey"
>;

export function useGatewayMcpUserCredentialControl({
  organizationId,
  server,
  oauthErrorMessage,
  returnPath,
  onAfterSave,
  onAfterDelete,
}: {
  organizationId: string;
  server: GatewayMcpUserCredentialServerInput | null;
  oauthErrorMessage?: string | null;
  returnPath?: string;
  onAfterSave?: () => void;
  onAfterDelete?: () => void;
}): GatewayMcpUserCredentialControl | undefined {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [authorizeError, setAuthorizeError] = useState<string | null>(null);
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
    setAuthorizeError(null);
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
    const handleAuthorize = async () => {
      setIsAuthorizing(true);
      setAuthorizeError(null);
      try {
        const destination = await startGatewayMcpOAuth({
          organizationId,
          serverId: server.id,
          tab: GATEWAY_MCP_DETAIL_TABS.connect,
          returnPath,
        });
        const isRelative = destination.startsWith("/");
        await router.push(
          isRelative ? stripBasePath(destination) : destination,
        );
        if (isRelative) {
          setIsAuthorizing(false);
        }
      } catch (error) {
        setIsAuthorizing(false);
        setAuthorizeError(
          error instanceof Error
            ? error.message
            : "Could not start OAuth sign-in.",
        );
        throw error;
      }
    };
    return {
      mode: "oauth",
      hasCredential: server.hasUserCredential,
      isAuthorizing,
      isDeleting: deleteMutation.isPending,
      errorMessage: authorizeError ?? deleteError ?? oauthErrorMessage ?? null,
      onAuthorize: handleAuthorize,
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
      onAfterSave?.();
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
