import { isGatewayModelAllowed } from "@/src/features/ai-gateway/fns/isGatewayModelAllowed";
import { toGatewayAllowedModelsSet } from "@/src/features/ai-gateway/fns/toGatewayAllowedModelsSet";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { useGatewayModelConnections } from "@/src/features/ai-gateway/hooks/useGatewayModelConnections";
import type { GatewayDecisionModelConnection } from "@/src/features/ai-gateway/types/gatewayGuardrail";

export type GatewayDecisionModelConnectionsState = {
  connections: GatewayDecisionModelConnection[] | undefined;
  isLoading: boolean;
};

/** Enabled gateway connections and models available for decision-model guardrails. */
export function useGatewayDecisionModelConnections(
  organizationId: string,
  { enabled }: { enabled: boolean },
): GatewayDecisionModelConnectionsState {
  const connections = useGatewayModelConnections(organizationId, {
    enabled,
    apiFormat: "openai.decisions",
  });
  const hasEligibleConnections = Boolean(
    connections.connections && connections.connections.length > 0,
  );
  const catalog = useGatewayModelCatalog(organizationId, {
    enabled: enabled && connections.isSuccess && hasEligibleConnections,
    apiFormat: "openai.decisions",
  });

  const isCatalogLoading =
    connections.isSuccess && hasEligibleConnections && catalog.isPending;

  const items =
    connections.connections && !isCatalogLoading
      ? connections.connections.map((connection) => {
          const result = catalog.results?.find(
            ({ connectionId }) => connectionId === connection.id,
          );
          const allowedModels = toGatewayAllowedModelsSet(
            connection.allowedModels,
          );
          const models =
            result?.success &&
            !result.modelListingDenied &&
            !(result.catalogUnavailable && allowedModels === null)
              ? result.models.filter((model) =>
                  isGatewayModelAllowed(allowedModels, model),
                )
              : [];

          return {
            id: connection.id,
            name: connection.name,
            provider: connection.provider,
            allowedModels: connection.allowedModels,
            models,
          };
        })
      : undefined;

  return {
    connections: items,
    isLoading: enabled && (connections.isLoading || isCatalogLoading),
  };
}
