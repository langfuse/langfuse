import {
  getConnectionDefaultModels,
  isAllowedDecisionModel,
  LLMAdapter,
  supportsDecisionModels,
  TEXT_ADAPTER_DECISION_MODEL_IDS,
} from "@langfuse/shared";

export type DecisionModelConnection = {
  provider: string;
  adapter: string;
  baseURL: string | null;
  customModels: readonly string[];
  withDefaultModels: boolean;
};

function defaultModelsFor({
  adapter,
  baseURL,
}: DecisionModelConnection): readonly string[] {
  if (adapter === LLMAdapter.TypeSafe) {
    return getConnectionDefaultModels({ adapter, baseURL });
  }
  return TEXT_ADAPTER_DECISION_MODEL_IDS[adapter as LLMAdapter] ?? [];
}

/** Decision models each connection can run, keyed by provider. */
export function decisionModelsByProvider(
  connections: readonly DecisionModelConnection[],
): Map<string, string[]> {
  const modelsByProvider = new Map<string, string[]>();
  for (const connection of connections) {
    if (!supportsDecisionModels(connection.adapter)) continue;
    const models = Array.from(
      new Set([
        ...connection.customModels,
        ...(connection.withDefaultModels ? defaultModelsFor(connection) : []),
      ]),
    ).filter((model) => isAllowedDecisionModel(connection.adapter, model));
    if (models.length > 0) modelsByProvider.set(connection.provider, models);
  }
  return modelsByProvider;
}
