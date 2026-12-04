import { env } from "@/src/env.mjs";
import type { McpFeatureModule } from "../tools";
import { handleRenderWidget, renderWidgetTool } from "./tools/renderWidget";

/**
 * MCP Apps: tools whose results render as interactive UI in hosts that
 * support the extension, with a text answer everywhere else.
 */
export const appsFeature = {
  name: "apps",
  description: "Render Langfuse charts inline in the chat (MCP Apps)",
  tools: [{ definition: renderWidgetTool, handler: handleRenderWidget }],
  // renderWidget queries the v2 views, so it is offered where queryMetrics
  // is. The in-app agent's 2025-era client declares no capabilities per
  // request (see clientMayRenderApps), so whether Halo hosts apps is a flag:
  // with it, the drawer renders them (features/in-app-agent, mcpApps).
  isEnabled: async (context) =>
    env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN === "true" &&
    (!context.inAppAgent ||
      env.LANGFUSE_IN_APP_AGENT_MCP_APPS_ENABLED === "true"),
} as const satisfies McpFeatureModule;
