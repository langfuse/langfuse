import { useMemo } from "react";

import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api, sendAsPostOption } from "@/src/utils/api";

/**
 * Resolves organization-level model prices (organization definitions and
 * Langfuse defaults) for the given model IDs.
 */
export function useGatewayModelPrices({
  organizationId,
  models,
  enabled,
}: {
  organizationId: string;
  models: readonly string[];
  enabled: boolean;
}) {
  const canReadOrganizationModels = useHasOrganizationAccess({
    organizationId,
    scope: "organizationModels:read",
  });
  const uniqueModels = useMemo(
    () => [...new Set(models.filter((model) => model.length > 0))].toSorted(),
    [models],
  );
  const canQuery = enabled && canReadOrganizationModels;
  const query = api.aiGateway.getModelPrices.useQuery(
    { orgId: organizationId, models: uniqueModels },
    {
      ...sendAsPostOption,
      enabled: canQuery && uniqueModels.length > 0,
    },
  );

  const getPrices = () => {
    if (!canQuery) return undefined;
    if (uniqueModels.length === 0) return {};
    return query.data;
  };

  return {
    canReadOrganizationModels,
    prices: getPrices(),
    isPending: canQuery && uniqueModels.length > 0 && query.isPending,
    isError: canQuery && uniqueModels.length > 0 && query.isError,
    refetch: query.refetch,
  };
}
