import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { api } from "@/src/utils/api";

/** Broadest exceeded spend budget applying to the caller, or null when none is exceeded. */
export function useGatewayExceededBudgetStatus(organizationId: string) {
  const { canManageGateway, isRecording } =
    useGatewaySettingsAccess(organizationId);
  const { data } = api.aiGateway.getBudgetStatus.useQuery(
    { orgId: organizationId },
    { enabled: isRecording === true },
  );

  if (isRecording !== true || !data?.exceeded) return null;

  return {
    canManageGateway,
    exceeded: data.exceeded,
  };
}
