import { isGatewayModelAllowed } from "@/src/features/ai-gateway/fns/isGatewayModelAllowed";
import { toGatewayAllowedModelsSet } from "@/src/features/ai-gateway/fns/toGatewayAllowedModelsSet";
import { GATEWAY_DECISION_MODEL_PROVIDERS } from "@/src/features/ai-gateway/types/gatewayGuardrail";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { RouterOutputs } from "@/src/utils/api";

export type GatewayDecisionModelConnection = {
  id: string;
  name: string;
  provider: GatewayProvider;
  allowedModels: string[] | null;
  models: string[];
};

/**
 * Enabled gateway connections that support `/v1/decisions`, together with their
 * enabled models reporting the `openai.decisions` API format.
 */
export function listGatewayDecisionModelConnections(
  connections: RouterOutputs["aiGateway"]["listModelConnections"],
  results: RouterOutputs["aiGateway"]["refreshModels"],
): GatewayDecisionModelConnection[] {
  const eligible = connections.filter((connection) =>
    (GATEWAY_DECISION_MODEL_PROVIDERS as readonly string[]).includes(
      connection.provider,
    ),
  );

  return eligible.map((connection) => {
    const result = results.find(
      ({ connectionId }) => connectionId === connection.id,
    );
    const allowedModels = toGatewayAllowedModelsSet(connection.allowedModels);
    const models =
      result?.success &&
      !result.modelListingDenied &&
      !(result.catalogUnavailable && allowedModels === null)
        ? result.models.filter(
            (model) =>
              isGatewayModelAllowed(allowedModels, model) &&
              Boolean(
                result.modelApiFormats?.[model]?.includes("openai.decisions"),
              ),
          )
        : [];

    return {
      id: connection.id,
      name: connection.name,
      provider: connection.provider,
      allowedModels: connection.allowedModels,
      models,
    };
  });
}
