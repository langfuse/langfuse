import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import { api } from "@/src/utils/api";

/** Each provider credential's discovered models, or its failure. */
export function useGatewayModelCatalog(
  organizationId: string,
  { enabled, apiFormat }: { enabled: boolean; apiFormat?: GatewayApiFormat },
) {
  const query = api.aiGateway.refreshModels.useQuery(
    { orgId: organizationId, ...(apiFormat ? { apiFormat } : {}) },
    { enabled },
  );

  return {
    results: query.data,
    isPending: query.isPending,
    refetch: () => query.refetch(),
  };
}
