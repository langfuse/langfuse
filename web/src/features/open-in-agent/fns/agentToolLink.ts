import { AGENT_TOOLS } from "../constants/agentTools";
import type { AgentTool } from "../types";

export type AgentToolLink =
  | { tool: AgentTool; name: string; href: string }
  | { tool: AgentTool; name: string; isTooLong: true };

/** agentToolLink is the link that opens a tool with the prompt typed in, or says the prompt is too long for it. */
export function agentToolLink(tool: AgentTool, prompt: string): AgentToolLink {
  const { name, maxPromptBytes, link } = AGENT_TOOLS[tool];
  // Bytes, not characters: an accented letter or an emoji takes two to four.
  if (new TextEncoder().encode(prompt).length > maxPromptBytes) {
    return { tool, name, isTooLong: true };
  }
  return { tool, name, href: link(encodeURIComponent(prompt)) };
}
