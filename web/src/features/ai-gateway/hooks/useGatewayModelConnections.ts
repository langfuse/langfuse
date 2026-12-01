import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import { api } from "@/src/utils/api";

/** Provider credentials as every gateway reader sees them: no secrets, with their allowed models. */
export function useGatewayModelConnections(
  organizationId: string,
  options?: { enabled?: boolean; apiFormat?: GatewayApiFormat },
) {
  const query = api.aiGateway.listModelConnections.useQuery(
    {
      orgId: organizationId,
      ...(options?.apiFormat ? { apiFormat: options.apiFormat } : {}),
    },
    options?.enabled !== undefined ? { enabled: options.enabled } : undefined,
  );

  return {
    /** Undefined while loading or after an error. */
    connections: query.data,
    connectedProviders: new Set<GatewayProvider>(
      (query.data ?? []).map(({ provider }) => provider),
    ),
    isLoading: query.isLoading,
    isSuccess: query.isSuccess,
    isError: query.isError,
    refetch: () => query.refetch(),
  };
}
