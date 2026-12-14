import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import {
  GatewayMcpUserCredentialsTab,
  type GatewayMcpUserCredentialRevokeTarget,
} from "./GatewayMcpUserCredentialsTab";

export type ConnectedGatewayMcpUserCredentialsTabProps = {
  organizationId: string;
  serverId: string;
  isLoading: boolean;
  credentials: readonly GatewayMcpUserCredentialRow[];
  queryError: string | null;
};

export function ConnectedGatewayMcpUserCredentialsTab({
  organizationId,
  serverId,
  isLoading,
  credentials,
  queryError,
}: ConnectedGatewayMcpUserCredentialsTabProps) {
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const revokeMutation = api.aiGateway.mcp.revokeUserCredentials.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-credentials"),
  });

  const handleConfirmRevoke = async (
    target: GatewayMcpUserCredentialRevokeTarget,
  ) => {
    let anySucceeded = false;
    try {
      for (
        let offset = 0;
        offset < target.userIds.length;
        offset += GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE
      ) {
        const batch = target.userIds.slice(
          offset,
          offset + GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE,
        );
        await revokeMutation.mutateAsync({
          orgId: organizationId,
          id: serverId,
          userIds: batch,
        });
        anySucceeded = true;
      }
      await invalidateMcpServers({ updatedServerId: serverId });
    } catch (error) {
      if (anySucceeded) {
        await invalidateMcpServers({ updatedServerId: serverId });
      }
      reportNonTrpcError(error, "ai-gateway-mcp-credentials");
      throw error;
    }
  };

  const handleDismissError = () => {
    if (revokeMutation.status !== "idle") revokeMutation.reset();
  };

  return (
    <ConfirmationDialogController<GatewayMcpUserCredentialRevokeTarget>
      title={(target) =>
        target.userIds.length === 1
          ? `Revoke credential for ${target.label}`
          : `Revoke ${target.userIds.length} user credentials`
      }
      text={(target) =>
        target.userIds.length === 1
          ? `Revoking deletes the stored API key for ${target.label}. They will have to add it again before their next call.`
          : `Revoking deletes the stored API keys for ${target.userIds.length} selected users. They will each have to add their key again before their next call.`
      }
      confirmLabel="Revoke"
      variant="destructive"
      noCapture
      loading={revokeMutation.isPending}
      error={
        revokeMutation.isError
          ? (revokeMutation.error?.message ?? "Could not revoke credential.")
          : undefined
      }
      onConfirm={handleConfirmRevoke}
      onAfterDismiss={handleDismissError}
    >
      {({ openDialog }) => (
        <GatewayMcpUserCredentialsTab
          isLoading={isLoading}
          credentials={credentials}
          error={queryError}
          isRevoking={revokeMutation.isPending}
          onRequestRevoke={openDialog}
        />
      )}
    </ConfirmationDialogController>
  );
}
