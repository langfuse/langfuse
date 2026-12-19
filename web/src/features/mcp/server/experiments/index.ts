import { env } from "@/src/env.mjs";
import type { McpFeatureModule } from "../tools";
import {
  handleListExperimentItems,
  listExperimentItemsTool,
} from "@/src/features/mcp/server/experiments/tools/listExperimentItems";
import {
  handleListExperiments,
  listExperimentsTool,
} from "@/src/features/mcp/server/experiments/tools/listExperiments";

export const experimentsFeature = {
  name: "experiments",
  toolset: "experiments",
  description: "Review experiments and experiment items",
  tools: [
    {
      definition: listExperimentsTool,
      handler: handleListExperiments,
    },
    {
      definition: listExperimentItemsTool,
      handler: handleListExperimentItems,
    },
  ],
  isEnabled: async () =>
    env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN === "true",
} as const satisfies McpFeatureModule;
