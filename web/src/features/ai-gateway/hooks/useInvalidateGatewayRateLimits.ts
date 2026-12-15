import { useCallback } from "react";

import { api } from "@/src/utils/api";

export function useInvalidateGatewayRateLimits(organizationId: string) {
  const utils = api.useUtils();
  return useCallback(async () => {
    await Promise.all([
      utils.aiGateway.rateLimits.list.invalidate({
        orgId: organizationId,
      }),
      utils.aiGateway.rateLimits.listMatching.invalidate({
        orgId: organizationId,
      }),
    ]);
  }, [organizationId, utils]);
}
