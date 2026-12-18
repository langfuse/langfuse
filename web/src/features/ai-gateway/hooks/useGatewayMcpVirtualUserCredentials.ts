import { useRouter } from "next/router";
import { useState } from "react";

import type { GatewayMcpVirtualUserCredentialEntry } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { startGatewayMcpOAuth } from "@/src/features/ai-gateway/fns/gatewayUrls/startGatewayMcpOAuth";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpVirtualServerSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { stripBasePath } from "@/src/utils/redirect";

export function useGatewayMcpVirtualUserCredentials({
  organizationId,
  virtualServerId,
  sources,
  oauthErrorServerId,
  oauthErrorMessage,
  returnPath,
  onAfterDelete,
}: {
  organizationId: string;
  virtualServerId?: string;
  sources: readonly GatewayMcpVirtualServerSourceRow[];
  oauthErrorServerId?: string | null;
  oauthErrorMessage?: string | null;
  returnPath?: string;
  onAfterDelete?: () => void;
}): GatewayMcpVirtualUserCredentialEntry[] {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const [authorizingServerId, setAuthorizingServerId] = useState<string | null>(
    null,
  );
  const [savingServerId, setSavingServerId] = useState<string | null>(null);
  const [deletingServerId, setDeletingServerId] = useState<string | null>(null);
  const [errorByServerId, setErrorByServerId] = useState<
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

  const userScopedSources = sources.filter(
    (source) =>
      source.authType === "API_KEY_USER" || source.authType === "OAUTH_USER",
  );

  const setServerError = (serverId: string, message: string | null) => {
    setErrorByServerId((current) => ({ ...current, [serverId]: message }));
  };

  const invalidateAfterMutation = async (sourceServerId: string) => {
    await invalidateMcpServers({ updatedServerId: sourceServerId });
    if (virtualServerId) {
      await invalidateMcpServers({ updatedServerId: virtualServerId });
    }
  };

  return userScopedSources.map((source) => {
    const oauthBannerError =
      oauthErrorServerId === source.serverId ? oauthErrorMessage : null;
    const errorMessage =
      errorByServerId[source.serverId] ?? oauthBannerError ?? null;

    const handleDelete = async () => {
      setDeletingServerId(source.serverId);
      setServerError(source.serverId, null);
      try {
        await deleteMutation.mutateAsync({
          orgId: organizationId,
          id: source.serverId,
        });
        await invalidateAfterMutation(source.serverId);
        onAfterDelete?.();
      } catch (error) {
        const fallbackMessage =
          source.authType === "OAUTH_USER"
            ? "Could not disconnect OAuth."
            : "Could not remove API key.";
        setServerError(
          source.serverId,
          error instanceof Error ? error.message : fallbackMessage,
        );
        reportNonTrpcError(error, "ai-gateway-mcp-credentials");
        throw error;
      } finally {
        setDeletingServerId(null);
      }
    };

    if (source.authType === "OAUTH_USER") {
      const handleAuthorize = async () => {
        setAuthorizingServerId(source.serverId);
        setServerError(source.serverId, null);
        try {
          const destination = await startGatewayMcpOAuth({
            organizationId,
            serverId: source.serverId,
            tab: GATEWAY_MCP_DETAIL_TABS.connect,
            returnPath,
          });
          const isRelative = destination.startsWith("/");
          await router.push(
            isRelative ? stripBasePath(destination) : destination,
          );
          if (isRelative) {
            setAuthorizingServerId(null);
          }
        } catch (error) {
          setAuthorizingServerId(null);
          setServerError(
            source.serverId,
            error instanceof Error
              ? error.message
              : "Could not start OAuth sign-in.",
          );
          throw error;
        }
      };

      return {
        serverId: source.serverId,
        serverName: source.serverName,
        control: {
          mode: "oauth" as const,
          hasCredential: source.hasUserCredential,
          isAuthorizing: authorizingServerId === source.serverId,
          isDeleting: deletingServerId === source.serverId,
          errorMessage,
          onAuthorize: handleAuthorize,
          onDelete: handleDelete,
        },
      };
    }

    const handleSave = async (apiKey: string) => {
      setSavingServerId(source.serverId);
      setServerError(source.serverId, null);
      try {
        await setMutation.mutateAsync({
          orgId: organizationId,
          id: source.serverId,
          apiKey,
        });
        await invalidateAfterMutation(source.serverId);
      } catch (error) {
        setServerError(
          source.serverId,
          error instanceof Error ? error.message : "Could not save API key.",
        );
        reportNonTrpcError(error, "ai-gateway-mcp-credentials");
        throw error;
      } finally {
        setSavingServerId(null);
      }
    };

    return {
      serverId: source.serverId,
      serverName: source.serverName,
      control: {
        mode: "api_key" as const,
        hasCredential: source.hasUserCredential,
        displaySecretKey: source.userCredentialDisplayKey,
        isSaving: savingServerId === source.serverId,
        isDeleting: deletingServerId === source.serverId,
        errorMessage,
        onSave: handleSave,
        onDelete: handleDelete,
      },
    };
  });
}
