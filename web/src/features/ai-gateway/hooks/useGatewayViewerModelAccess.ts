import { useMemo } from "react";

import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { api } from "@/src/utils/api";

/**
 * Loads the current viewer's effective model access policies while keeping
 * loading and error states distinct from `null` (unrestricted Default `*`).
 */
export function useGatewayViewerModelAccess(
  organizationId: string,
  options?: { enabled?: boolean },
) {
  const query =
    api.aiGateway.modelAccessPolicies.getEffectiveForViewer.useQuery(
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
