import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { api } from "@/src/utils/api";

const DISABLED_MANAGED_IDENTITY_REASON =
  "Managed identity auth must be enabled on this deployment. Set LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED=true to enable it.";

export type GatewayAzureManagedIdentityState = {
  isLangfuseCloud: boolean;
  isAvailable: boolean;
  unavailableReason: string | null;
};

/** Loads whether self-hosted Azure managed identity auth is enabled on this deployment. */
export function useGatewayAzureManagedIdentity(params: {
  organizationId: string;
  enabled: boolean;
}): GatewayAzureManagedIdentityState {
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const availabilityQuery =
    api.aiGateway.getAzureManagedIdentityAvailability.useQuery(
      { orgId: params.organizationId },
      { enabled: params.enabled && !isLangfuseCloud },
    );
  const isAvailable =
    !isLangfuseCloud && availabilityQuery.data?.enabled === true;

  return {
    isLangfuseCloud,
    isAvailable,
    unavailableReason:
      !isLangfuseCloud && availabilityQuery.data && !isAvailable
        ? DISABLED_MANAGED_IDENTITY_REASON
        : null,
  };
}
