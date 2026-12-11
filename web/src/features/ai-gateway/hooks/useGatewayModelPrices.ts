import { useCallback, useMemo } from "react";

import { chunkGatewayModelNames } from "@/src/features/ai-gateway/fns/chunkGatewayModelNames";
import type { GatewayModelPrices } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api, sendAsPostOption } from "@/src/utils/api";

/**
 * Resolves organization-level model prices (organization definitions and
 * Langfuse defaults) for the given model IDs, chunking requests above the
 * server's batch cap.
 */
export function useGatewayModelPrices({
  organizationId,
  models,
  enabled,
  silentErrorToast = false,
}: {
  organizationId: string;
  models: readonly string[];
  enabled: boolean;
  /** Suppresses global QueryCache error toasts when the caller renders its own error UI. */
  silentErrorToast?: boolean;
}) {
  const canReadOrganizationModels = useHasOrganizationAccess({
    organizationId,
    scope: "organizationModels:read",
  });
  const modelChunks = useMemo(() => chunkGatewayModelNames(models), [models]);
  const canQuery = enabled && canReadOrganizationModels;
  const queries = api.useQueries((t) =>
    canQuery
      ? modelChunks.map((chunk) =>
          t.aiGateway.getModelPrices(
            { orgId: organizationId, models: chunk },
            {
              ...sendAsPostOption,
              ...(silentErrorToast ? { meta: { silentAllErrors: true } } : {}),
            },
          ),
        )
      : [],
  );

  const isPending = canQuery && queries.some((query) => query.isPending);
  const isError = canQuery && queries.some((query) => query.isError);

  const prices = useMemo<GatewayModelPrices | undefined>(() => {
    if (!canQuery) return undefined;
    if (modelChunks.length === 0) return {};
    if (isPending || isError) return undefined;
    const entries: [string, GatewayModelPrices[string]][] = [];
    for (const query of queries) {
      if (!query.data) return undefined;
      entries.push(...Object.entries(query.data));
    }
    return Object.fromEntries(entries);
  }, [canQuery, isError, isPending, modelChunks.length, queries]);

  const refetch = useCallback(
    () => Promise.all(queries.map((query) => query.refetch())),
    [queries],
  );

  return {
    canReadOrganizationModels,
    prices,
    isPending,
    isError,
    refetch,
  };
}
