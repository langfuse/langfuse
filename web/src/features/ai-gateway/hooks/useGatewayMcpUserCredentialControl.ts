import { useRouter } from "next/router";
import { useState } from "react";

import { env } from "@/src/env.mjs";
import type {
  GatewayMcpUserCredentialControl,
  GatewayMcpVirtualUserCredentialEntry,
} from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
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
  "id" | "name" | "authType" | "hasUserCredential" | "userCredentialDisplayKey"
>;

export function useGatewayMcpVirtualUserCredentials({
  organizationId,
  server,
}: {
  organizationId: string;
  server: GatewayMcpServerRow | null;
}): GatewayMcpVirtualUserCredentialEntry[] {
  const isVirtual = server?.type === "VIRTUAL";
  return useGatewayMcpUserCredentialControls({
    organizationId,
    alsoInvalidateServerId: isVirtual ? server.id : undefined,
    servers: isVirtual
      ? server.virtualSources.map((source) => ({
          id: source.serverId,
          name: source.serverName,
          authType: source.authType,
          hasUserCredential: source.hasUserCredential,
          userCredentialDisplayKey: source.userCredentialDisplayKey,
        }))
      : [],
  });
}

function openGatewayMcpServerConnectInNewTab(
  organizationId: string,
  serverId: string,
) {
  const basePath = (env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
  const path = buildGatewayMcpServerPath(organizationId, serverId, {
    tab: GATEWAY_MCP_DETAIL_TABS.connect,
  });
  window.open(`${basePath}${path}`, "_blank", "noopener,noreferrer");
}

function addId(current: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(current);
  next.add(id);
  return next;
}

function removeId(current: ReadonlySet<string>, id: string): Set<string> {
  if (!current.has(id)) return new Set(current);
  const next = new Set(current);
  next.delete(id);
  return next;
}

function useGatewayMcpUserCredentialControls({
  organizationId,
  servers,
  alsoInvalidateServerId,
  oauthErrorMessage,
  openOAuthInNewTab = true,
  onAfterSave,
  onAfterDelete,
}: {
  organizationId: string;
  servers: readonly GatewayMcpUserCredentialServerInput[];
  alsoInvalidateServerId?: string;
  oauthErrorMessage?: string | null;
  openOAuthInNewTab?: boolean;
  onAfterSave?: () => void;
  onAfterDelete?: () => void;
}): GatewayMcpVirtualUserCredentialEntry[] {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const [savingServerIds, setSavingServerIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [authorizingServerIds, setAuthorizingServerIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [deletingServerIds, setDeletingServerIds] = useState<Set<string>>(
    () => new Set(),
  );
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

  const setServerError = (serverId: string, message: string | null) =>
    setErrorByServerId((current) => ({ ...current, [serverId]: message }));

  const invalidateAfterMutation = (serverId: string) =>
    invalidateMcpServers({
      updatedServerIds: alsoInvalidateServerId
        ? [serverId, alsoInvalidateServerId]
        : [serverId],
    });

  return servers
    .filter(
      (server) =>
        server.authType === "API_KEY_USER" || server.authType === "OAUTH_USER",
    )
    .map((server) => {
      const errorMessage =
        errorByServerId[server.id] ?? oauthErrorMessage ?? null;

      const handleDelete = async () => {
        setDeletingServerIds((current) => addId(current, server.id));
        setServerError(server.id, null);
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
          setServerError(
            server.id,
            error instanceof Error ? error.message : fallbackMessage,
          );
          reportNonTrpcError(error, "ai-gateway-mcp-credentials");
          throw error;
        } finally {
          setDeletingServerIds((current) => removeId(current, server.id));
        }
      };

      if (server.authType === "OAUTH_USER") {
        const handleAuthorize = async () => {
          if (openOAuthInNewTab) {
            openGatewayMcpServerConnectInNewTab(organizationId, server.id);
            return;
          }
          setAuthorizingServerIds((current) => addId(current, server.id));
          setServerError(server.id, null);
          try {
            const destination = await startGatewayMcpOAuth({
              organizationId,
              serverId: server.id,
              tab: GATEWAY_MCP_DETAIL_TABS.connect,
            });
            const isRelative = destination.startsWith("/");
            await router.push(
              isRelative ? stripBasePath(destination) : destination,
            );
            if (isRelative) {
              setAuthorizingServerIds((current) =>
                removeId(current, server.id),
              );
            }
          } catch (error) {
            setAuthorizingServerIds((current) => removeId(current, server.id));
            setServerError(
              server.id,
              error instanceof Error
                ? error.message
                : "Could not start OAuth sign-in.",
            );
            throw error;
          }
        };

        return {
          serverId: server.id,
          serverName: server.name,
          control: {
            mode: "oauth" as const,
            hasCredential: server.hasUserCredential,
            isAuthorizing: authorizingServerIds.has(server.id),
            isDeleting: deletingServerIds.has(server.id),
            errorMessage,
            onAuthorize: handleAuthorize,
            onDelete: handleDelete,
          },
        };
      }

      const handleSave = async (apiKey: string) => {
        setSavingServerIds((current) => addId(current, server.id));
        setServerError(server.id, null);
        try {
          await setMutation.mutateAsync({
            orgId: organizationId,
            id: server.id,
            apiKey,
          });
          await invalidateAfterMutation(server.id);
          onAfterSave?.();
        } catch (error) {
          setServerError(
            server.id,
            error instanceof Error ? error.message : "Could not save API key.",
          );
          reportNonTrpcError(error, "ai-gateway-mcp-credentials");
          throw error;
        } finally {
          setSavingServerIds((current) => removeId(current, server.id));
        }
      };

      return {
        serverId: server.id,
        serverName: server.name,
        control: {
          mode: "api_key" as const,
          hasCredential: server.hasUserCredential,
          displaySecretKey: server.userCredentialDisplayKey,
          isSaving: savingServerIds.has(server.id),
          isDeleting: deletingServerIds.has(server.id),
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
  openOAuthInNewTab = false,
  onAfterSave,
  onAfterDelete,
}: {
  organizationId: string;
  server: GatewayMcpUserCredentialServerInput | null;
  oauthErrorMessage?: string | null;
  openOAuthInNewTab?: boolean;
  onAfterSave?: () => void;
  onAfterDelete?: () => void;
}): GatewayMcpUserCredentialControl | undefined {
  const entries = useGatewayMcpUserCredentialControls({
    organizationId,
    servers: server ? [server] : [],
    oauthErrorMessage,
    openOAuthInNewTab,
    onAfterSave,
    onAfterDelete,
  });
  return entries[0]?.control;
}
