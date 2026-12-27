import type { McpFeatureModule } from "../tools";
import { getHealthTool, handleGetHealth } from "./tools/getHealth";

export const healthFeature = {
  name: "health",
  toolset: "platform",
  description: "Check Langfuse health",
  tools: [
    {
      definition: getHealthTool,
      handler: handleGetHealth,
    },
  ],
} as const satisfies McpFeatureModule;
