import {
  compileGatewayModelAccessPolicies,
  type GatewayModelAccessPolicyMatcherInput,
} from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { getGatewayModelPrice } from "@/src/features/ai-gateway/fns/getGatewayModelPrice";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import type { GatewayModelPrices } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { RouterOutputs } from "@/src/utils/api";

type ModelRefreshResult = RouterOutputs["aiGateway"]["refreshModels"][number];

/** Enabled models without a matching organization or Langfuse price, per connection. */
export function getGatewayUnpricedModelCounts(
  results: ModelRefreshResult[],
  connections: ReadonlyArray<{
    id: string;
    name: string;
    provider: GatewayProvider;
  }>,
  modelPrices: GatewayModelPrices,
  policyPatterns: readonly GatewayModelAccessPolicyMatcherInput[] | null = null,
): Record<string, number> {
  const connectionsById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  const policyMatcher = compileGatewayModelAccessPolicies(policyPatterns);
  return Object.fromEntries(
    results.flatMap((result) => {
      const connection = connectionsById.get(result.connectionId);
      if (!result.success || !connection) return [];
      if (providerReportsBilledCost(connection.provider)) return [];
      if (result.catalogUnavailable) return [];
      const unpricedCount = result.models.filter((model) => {
        const isPriced = getGatewayModelPrice(modelPrices, model) !== undefined;
        return (
          !isPriced &&
          policyMatcher.matches(
            formatGatewayModelSlug(connection.name, model),
            {
              isPriced: false,
            },
          )
        );
      }).length;
      return [[result.connectionId, unpricedCount]];
    }),
  );
}
