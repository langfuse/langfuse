import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { api } from "@/src/utils/api";

/** The caller's own user-level budget for non-managers while spend is recorded, or null. */
export function useGatewayOwnUserBudget(organizationId: string) {
  const { canManageGateway, isRecording } =
    useGatewaySettingsAccess(organizationId);
  const shouldFetch = !canManageGateway && isRecording === true;
  const { data } = api.aiGateway.getOwnUserBudget.useQuery(
    { orgId: organizationId },
    { enabled: shouldFetch },
  );

  if (!shouldFetch || !data) return null;

  return data;
}
