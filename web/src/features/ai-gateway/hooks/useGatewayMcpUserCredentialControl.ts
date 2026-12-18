import { useState } from "react";

import type {
  GatewayMcpUserCredentialControl,
  GatewayMcpVirtualUserCredentialEntry,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { useGatewayMcpOAuthStart } from "@/src/features/ai-gateway/hooks/useGatewayMcpOAuthStart";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export type GatewayMcpUserCredentialServerInput = Pick<
  GatewayMcpServerRow,
  "id" | "name" | "authType" | "hasUserCredential" | "userCredentialDisplayKey"
>;

export function useGatewayMcpUserCredentialControls({
  organizationId,
  servers,
  alsoInvalidateServerId,
  oauthErrorServerId,
  oauthErrorMessage,
  returnPath,
  onAfterSave,
  onAfterDelete,
}: {
  organizationId: string;
  servers: readonly GatewayMcpUserCredentialServerInput[];
  alsoInvalidateServerId?: string;
  oauthErrorServerId?: string | null;
  oauthErrorMessage?: string | null;
  returnPath?: string;
  onAfterSave?: () => void;
  onAfterDelete?: () => void;
}): GatewayMcpVirtualUserCredentialEntry[] {
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const oauth = useGatewayMcpOAuthStart(organizationId);
  const [savingServerId, setSavingServerId] = useState<string | null>(null);
  const [deletingServerId, setDeletingServerId] = useState<string | null>(null);
  const [mutationErrorByServerId, setMutationErrorByServerId] = useState<
    Record<string, string | null>
  >({});

  const setMutation = api.aiGateway.mcp.setUserCredential.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-credentials"),
  });
  const deleteMutation = api.aiGateway.mcp.deleteUserCredential.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-credentials"),
  });

  const setMutationError = (serverId: string, message: string | null) => {
    setMutationErrorByServerId((current) => ({
      ...current,
      [serverId]: message,
    }));
  };

  const invalidateAfterMutation = async (serverId: string) => {
    await invalidateMcpServers({ updatedServerId: serverId });
    if (alsoInvalidateServerId && alsoInvalidateServerId !== serverId) {
      await invalidateMcpServers({ updatedServerId: alsoInvalidateServerId });
    }
  };

  return servers
    .filter(
      (server) =>
        server.authType === "API_KEY_USER" || server.authType === "OAUTH_USER",
    )
    .map((server) => {
      const oauthBannerError =
        oauthErrorServerId === undefined || oauthErrorServerId === server.id
          ? oauthErrorMessage
          : null;
      const errorMessage =
        oauth.errorByServerId[server.id] ??
        mutationErrorByServerId[server.id] ??
        oauthBannerError ??
        null;

      const handleDelete = async () => {
        setDeletingServerId(server.id);
        oauth.clearServerError(server.id);
        setMutationError(server.id, null);
        try {
          await deleteMutation.mutateAsync({
            orgId: organizationId,
            id: server.id,
          });
          await invalidateAfterMutation(server.id);
          onAfterDelete?.();
        } catch (error) {
          const fallbackMessage =
            server.authType === "OAUTH_USER"
              ? "Could not disconnect OAuth."
              : "Could not remove API key.";
          setMutationError(
            server.id,
            error instanceof Error ? error.message : fallbackMessage,
          );
          reportNonTrpcError(error, "ai-gateway-mcp-credentials");
          throw error;
        } finally {
          setDeletingServerId(null);
        }
      };

      if (server.authType === "OAUTH_USER") {
        const handleAuthorize = async () => {
          setMutationError(server.id, null);
          await oauth.startOAuth({
            serverId: server.id,
            tab: GATEWAY_MCP_DETAIL_TABS.connect,
            returnPath,
          });
        };

        return {
          serverId: server.id,
          serverName: server.name,
          control: {
            mode: "oauth" as const,
            hasCredential: server.hasUserCredential,
            isAuthorizing: oauth.authorizingServerId === server.id,
            isDeleting: deletingServerId === server.id,
            errorMessage,
            onAuthorize: handleAuthorize,
            onDelete: handleDelete,
          },
        };
      }

      const handleSave = async (apiKey: string) => {
        setSavingServerId(server.id);
        setMutationError(server.id, null);
        try {
          await setMutation.mutateAsync({
            orgId: organizationId,
            id: server.id,
            apiKey,
          });
          await invalidateAfterMutation(server.id);
          onAfterSave?.();
        } catch (error) {
          setMutationError(
            server.id,
            error instanceof Error ? error.message : "Could not save API key.",
          );
          reportNonTrpcError(error, "ai-gateway-mcp-credentials");
          throw error;
        } finally {
          setSavingServerId(null);
        }
      };

      return {
        serverId: server.id,
        serverName: server.name,
        control: {
          mode: "api_key" as const,
          hasCredential: server.hasUserCredential,
          displaySecretKey: server.userCredentialDisplayKey,
          isSaving: savingServerId === server.id,
          isDeleting: deletingServerId === server.id,
          errorMessage,
          onSave: handleSave,
          onDelete: handleDelete,
        },
      };
    });
}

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
  const entries = useGatewayMcpUserCredentialControls({
    organizationId,
    servers: server ? [server] : [],
    oauthErrorMessage,
    returnPath,
    onAfterSave,
    onAfterDelete,
  });
  return entries[0]?.control;
}
