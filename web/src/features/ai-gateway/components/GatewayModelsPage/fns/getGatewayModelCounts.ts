import type { GatewayModelCount } from "@/src/features/ai-gateway/components/GatewayModelsPage/types/gatewayModelCount";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import type { RouterOutputs } from "@/src/utils/api";

type ModelRefreshResult = RouterOutputs["aiGateway"]["refreshModels"][number];

/** Enabled and discovered model counts per connection under active access policies; failed discoveries are left out. */
export function getGatewayModelCounts(
  results: ModelRefreshResult[],
  connections: ReadonlyArray<{ id: string; name: string }>,
  policyPatterns: readonly (readonly string[])[] | null = null,
): Record<string, GatewayModelCount> {
  const connectionsById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  const matchesPolicies = compileGatewayModelAccessPolicies(policyPatterns);
  return Object.fromEntries(
    results.flatMap<[string, GatewayModelCount]>((result) => {
      const connection = connectionsById.get(result.connectionId);
      if (!result.success || !connection) return [];
      if (result.catalogUnavailable) {
        if (policyPatterns === null) {
          return [[result.connectionId, { enabled: "all" as const }]];
        }
        return [];
      }
      const enabled = result.models.filter((model) =>
        matchesPolicies(formatGatewayModelSlug(connection.name, model)),
      ).length;
      return [[result.connectionId, { enabled, total: result.models.length }]];
    }),
  );
}
