import type { McpFeatureModule } from "../tools";
import {
  handleListLlmConnections,
  listLlmConnectionsTool,
} from "./tools/listLlmConnections";

export const llmConnectionsFeature = {
  name: "llmConnections",
  toolset: "models",
  description: "Inspect the project's LLM connections",
  tools: [
    { definition: listLlmConnectionsTool, handler: handleListLlmConnections },
  ],
} as const satisfies McpFeatureModule;
