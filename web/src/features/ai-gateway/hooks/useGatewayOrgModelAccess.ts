import { useMemo } from "react";

import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { api } from "@/src/utils/api";

/**
 * Loads org-wide reachable model access policies (Default plus every assigned
 * custom policy) for gateway managers, keeping loading/error distinct from null.
 */
export function useGatewayOrgModelAccess(
  organizationId: string,
  options?: { enabled?: boolean },
) {
  const query = api.aiGateway.modelAccessPolicies.getOrgEffective.useQuery(
    { orgId: organizationId },
    { enabled: options?.enabled ?? true },
  );

  const matchesModel = useMemo(
    () =>
      query.isSuccess
        ? compileGatewayModelAccessPolicies(query.data).matches
        : undefined,
    [query.data, query.isSuccess],
  );

  return {
    isPending: query.isPending,
    isError: query.isError,
    isSuccess: query.isSuccess,
    patterns: query.isSuccess ? query.data : undefined,
    matchesModel,
    refetch: query.refetch,
  };
}
