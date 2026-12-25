import { LLMAdapter, supportedModels } from "@langfuse/shared";

/** Returns a connection's custom models plus, if enabled, its adapter's default models. */
export function getConnectionAvailableModels(connection: {
  adapter: LLMAdapter;
  customModels: string[];
  withDefaultModels: boolean;
}): string[] {
  return Array.from(
    new Set([
      ...connection.customModels,
      ...(connection.withDefaultModels
        ? supportedModels[connection.adapter]
        : []),
    ]),
  );
}

/**
 * Whether the connection's endpoint lists its models: OpenAI and Anthropic
 * endpoints do, a `{model}` URL serves one model and lists none.
 */
export function canDiscoverModels<
  T extends { adapter: LLMAdapter; baseURL: string | null },
>(
  connection: T,
): connection is T & { adapter: LLMAdapter.OpenAI | LLMAdapter.Anthropic } {
  return (
    (connection.adapter === LLMAdapter.OpenAI ||
      connection.adapter === LLMAdapter.Anthropic) &&
    !connection.baseURL?.includes("{model}")
  );
}
