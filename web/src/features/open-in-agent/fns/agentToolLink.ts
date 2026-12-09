import { AGENT_TOOLS } from "../constants/agentTools";
import type { AgentTool } from "../types";

export type AgentToolLink =
  | { tool: AgentTool; name: string; href: string }
  | { tool: AgentTool; name: string; tooLongBy: number };

/** agentToolLink is the link that opens a tool with the prompt typed in, or by how much the prompt is too long for it. */
export function agentToolLink(tool: AgentTool, prompt: string): AgentToolLink {
  const { name, maxPromptLength, link } = AGENT_TOOLS[tool];
  if (prompt.length > maxPromptLength) {
    return { tool, name, tooLongBy: prompt.length - maxPromptLength };
  }
  return { tool, name, href: link(encodeURIComponent(prompt)) };
}
