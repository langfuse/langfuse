import type { McpFeatureModule } from "../tools";
import { isHaloOverMcpEnabled } from "./haloRuns";
import { haloTaskKind } from "./tasks";
import { askHaloTool, handleAskHalo } from "./tools";

export const haloFeature = {
  name: "halo",
  toolset: "halo",
  description: "Delegate investigations to Halo, Langfuse's AI agent",
  isEnabled: isHaloOverMcpEnabled,
  taskKinds: [haloTaskKind],
  tools: [{ definition: askHaloTool, handler: handleAskHalo }],
} as const satisfies McpFeatureModule;
