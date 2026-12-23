import {
  AGENT_TOOLS,
  type AgentTool,
} from "../OpenInAgentButton.constants.pure";

export type AgentToolLink =
  | { tool: AgentTool; name: string; href: string }
  | { tool: AgentTool; name: string; isTooLong: true };

/** buildAgentToolLink returns the link that opens a tool with the prompt typed in, or says the prompt is too long for it. */
export function buildAgentToolLink(
  tool: AgentTool,
  prompt: string,
): AgentToolLink {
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
