import type { GatewayModelCount } from "@/src/features/ai-gateway/components/GatewayModelsPage/types/gatewayModelCount";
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

function isPricedModelSet(
  value: GatewayModelPrices | ReadonlySet<string>,
): value is ReadonlySet<string> {
  return value instanceof Set;
}

function resolveModelIsPriced(
  model: string,
  reportsBilledCost: boolean,
  modelPricing?: GatewayModelPrices | ReadonlySet<string>,
): boolean | undefined {
  if (reportsBilledCost) return true;
  if (modelPricing === undefined) return undefined;
  if (isPricedModelSet(modelPricing)) return modelPricing.has(model);
  return getGatewayModelPrice(modelPricing, model) !== undefined;
}

/** Enabled and discovered model counts per connection under active access policies; failed discoveries are left out. */
export function getGatewayModelCounts(
  results: ModelRefreshResult[],
  connections: ReadonlyArray<{
    id: string;
    name: string;
    provider?: GatewayProvider;
  }>,
  policyPatterns: readonly GatewayModelAccessPolicyMatcherInput[] | null = null,
  modelPricing?: GatewayModelPrices | ReadonlySet<string>,
): Record<string, GatewayModelCount> {
  const connectionsById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  const policyMatcher = compileGatewayModelAccessPolicies(policyPatterns);
  return Object.fromEntries(
    results.flatMap<[string, GatewayModelCount]>((result) => {
      const connection = connectionsById.get(result.connectionId);
      if (!result.success || !connection) return [];
      if (result.catalogUnavailable) {
        if (policyPatterns === null) {
          return [[result.connectionId, { enabled: "all" }]];
        }
        return [];
      }
      const reportsBilledCost =
        connection.provider !== undefined &&
        providerReportsBilledCost(connection.provider);
      const enabled = result.models.filter((model) => {
        const isPriced = resolveModelIsPriced(
          model,
          reportsBilledCost,
          modelPricing,
        );
        return policyMatcher.matches(
          formatGatewayModelSlug(connection.name, model),
          isPriced !== undefined ? { isPriced } : undefined,
        );
      }).length;
      return [[result.connectionId, { enabled, total: result.models.length }]];
    }),
  );
}
