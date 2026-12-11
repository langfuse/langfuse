import { AGENT_TOOLS } from "../constants/agentTools";
import type { AgentTool } from "../types";

export type AgentToolLink =
  | { tool: AgentTool; name: string; href: string }
  | { tool: AgentTool; name: string; isTooLong: true };

/** agentToolLink is the link that opens a tool with the prompt typed in, or says the prompt is too long for it. */
export function agentToolLink(tool: AgentTool, prompt: string): AgentToolLink {
  const { name, promptCap, link } = AGENT_TOOLS[tool];
  const href = link(encodeURIComponent(prompt));
  if (sizeIn(promptCap.unit, prompt, href) > promptCap.max) {
    return { tool, name, isTooLong: true };
  }
  return { tool, name, href };
}

/** The prompt's size in the unit a tool cuts at: an accented letter or an emoji is one character but two to four bytes, and several link characters. */
function sizeIn(
  unit: "characters" | "bytes" | "linkCharacters",
  prompt: string,
  href: string,
): number {
  if (unit === "bytes") return new TextEncoder().encode(prompt).length;
  if (unit === "linkCharacters") return href.length;
  return prompt.length;
}
