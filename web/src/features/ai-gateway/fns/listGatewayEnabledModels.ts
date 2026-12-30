import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import type { RouterOutputs } from "@/src/utils/api";

/** Every discovered model across the organization's enabled provider connections. */
export function listGatewayEnabledModels(
  connections: RouterOutputs["aiGateway"]["listModelConnections"],
  results: RouterOutputs["aiGateway"]["refreshModels"],
): GatewayEnabledModels {
  const catalogs = connections.map((connection) => {
    const result = results.find(
      ({ connectionId }) => connectionId === connection.id,
    );
    const isCatalogUnknown =
      !result?.success || Boolean(result.catalogUnavailable);
    const models =
      result?.success && !isCatalogUnknown
        ? result.models.map((model) => ({
            slug: formatGatewayModelSlug(connection.name, model),
            model,
            provider: connection.provider,
          }))
        : [];
    return { name: connection.name, isCatalogUnknown, models };
  });

  return {
    models: catalogs.flatMap(({ models }) => models),
    connections: catalogs.map(({ name, isCatalogUnknown }) => ({
      name,
      isCatalogUnknown,
    })),
  };
}
