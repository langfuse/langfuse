import { useCallback } from "react";

import { api } from "@/src/utils/api";

export function useInvalidateGatewayModelAccessPolicies(
  organizationId: string,
) {
  const utils = api.useUtils();
  return useCallback(async () => {
    await Promise.all([
      utils.aiGateway.modelAccessPolicies.list.invalidate({
        orgId: organizationId,
      }),
      utils.aiGateway.modelAccessPolicies.listMatching.invalidate({
        orgId: organizationId,
      }),
      utils.aiGateway.modelAccessPolicies.getEffectiveForViewer.invalidate({
        orgId: organizationId,
      }),
      utils.aiGateway.modelAccessPolicies.getOrgEffective.invalidate({
        orgId: organizationId,
      }),
    ]);
  }, [organizationId, utils]);
}
