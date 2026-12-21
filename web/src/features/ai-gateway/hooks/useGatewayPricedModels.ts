import { useCallback, useMemo } from "react";

import { chunkGatewayModelNames } from "@/src/features/ai-gateway/fns/chunkGatewayModelNames";
import { api, sendAsPostOption } from "@/src/utils/api";

/**
 * Resolves which model IDs have an organization or Langfuse default price,
 * available to any gateway reader without exposing price values.
 */
export function useGatewayPricedModels({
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
  const modelChunks = useMemo(() => chunkGatewayModelNames(models), [models]);
  const queries = api.useQueries((t) =>
    enabled
      ? modelChunks.map((chunk) =>
          t.aiGateway.modelAccessPolicies.getPricedModels(
            { orgId: organizationId, models: chunk },
            {
              ...sendAsPostOption,
              ...(silentErrorToast ? { meta: { silentAllErrors: true } } : {}),
            },
          ),
        )
      : [],
  );

  const isPending = enabled && queries.some((query) => query.isPending);
  const isError = enabled && queries.some((query) => query.isError);

  const pricedModels = useMemo<ReadonlySet<string> | undefined>(() => {
    if (!enabled) return undefined;
    if (modelChunks.length === 0) return new Set();
    if (isPending || isError) return undefined;
    const set = new Set<string>();
    for (const query of queries) {
      if (!query.data) return undefined;
      for (const model of query.data) set.add(model);
    }
    return set;
  }, [enabled, isError, isPending, modelChunks.length, queries]);

  const refetch = useCallback(
    () => Promise.all(queries.map((query) => query.refetch())),
    [queries],
  );

  return {
    pricedModels,
    isPending,
    isError,
    refetch,
  };
}
