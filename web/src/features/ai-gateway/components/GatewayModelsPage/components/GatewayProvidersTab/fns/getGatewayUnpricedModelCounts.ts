import { getGatewayModelPrice } from "@/src/features/ai-gateway/fns/getGatewayModelPrice";
import { isGatewayModelAllowed } from "@/src/features/ai-gateway/fns/isGatewayModelAllowed";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { toGatewayAllowedModelsSet } from "@/src/features/ai-gateway/fns/toGatewayAllowedModelsSet";
import type { GatewayModelPrices } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { RouterOutputs } from "@/src/utils/api";

type ModelRefreshResult = RouterOutputs["aiGateway"]["refreshModels"][number];

/** Enabled models without a matching organization or Langfuse price, per connection. */
export function getGatewayUnpricedModelCounts(
  results: ModelRefreshResult[],
  connections: ReadonlyArray<{
    id: string;
    provider: GatewayProvider;
    allowedModels: unknown;
  }>,
  modelPrices: GatewayModelPrices,
): Record<string, number> {
  const connectionsById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  return Object.fromEntries(
    results.flatMap((result) => {
      const connection = connectionsById.get(result.connectionId);
      if (!result.success || !connection) return [];
      if (providerReportsBilledCost(connection.provider)) return [];
      const allowedModels = toGatewayAllowedModelsSet(connection.allowedModels);
      if (result.catalogUnavailable && allowedModels === null) return [];
      const unpricedCount = result.models.filter(
        (model) =>
          isGatewayModelAllowed(allowedModels, model) &&
          getGatewayModelPrice(modelPrices, model) === undefined,
      ).length;
      return [[result.connectionId, unpricedCount]];
    }),
  );
}
