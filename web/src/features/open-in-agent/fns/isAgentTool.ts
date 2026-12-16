import { AGENT_TOOLS } from "../constants/agentTools";
import type { AgentTool } from "../types";

/** isAgentTool narrows a stored value back to a tool, so a stale or edited value is ignored. */
export function isAgentTool(value: unknown): value is AgentTool {
  return typeof value === "string" && Object.hasOwn(AGENT_TOOLS, value);
}
