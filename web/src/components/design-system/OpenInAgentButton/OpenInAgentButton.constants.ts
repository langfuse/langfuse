import { env } from "@/src/env.mjs";
import { imageMark } from "@/src/utils/imageMark";
import type { IconComponent } from "@langfuse/icons";
import { SiClaude, SiOpenai } from "@langfuse/icons/si";

/** A coding tool that takes a prompt through a link and opens with it typed in. */
export type AgentTool = "cursor" | "claudeCode" | "claudeDesktop" | "codex";

type AgentToolInfo = {
  name: string;
  /** The longest prompt the tool keeps whole, in the unit it cuts at. */
  promptCap: { max: number; unit: "characters" | "bytes" | "linkCharacters" };
  link: (encodedPrompt: string) => string;
};

export const AGENT_TOOLS: Record<AgentTool, AgentToolInfo> = {
  cursor: {
    name: "Cursor",
    // Cursor's limit is on the whole link, after both encodings.
    promptCap: { max: 10_000, unit: "linkCharacters" },
    // Cursor decodes the whole link before it reads the prompt, so the prompt takes a second encoding.
    link: (prompt) =>
      `cursor://anysphere.cursor-deeplink/prompt?text=${encodeURIComponent(prompt)}`,
  },
  claudeCode: {
    name: "Claude Code",
    // macOS types the decoded prompt into a terminal, which cuts a line at 1,024 bytes without a warning; the rest is
    // room for the command around it.
    promptCap: { max: 1_000, unit: "bytes" },
    link: (prompt) => `claude-cli://open?q=${prompt}`,
  },
  claudeDesktop: {
    name: "Claude Desktop",
    promptCap: { max: 14_000, unit: "characters" },
    link: (prompt) => `claude://code/new?q=${prompt}`,
  },
  codex: {
    name: "Codex",
    promptCap: { max: 10_000, unit: "characters" },
    link: (prompt) => `codex://new?prompt=${prompt}`,
  },
};

export const AGENT_TOOL_ORDER: AgentTool[] = [
  "cursor",
  "claudeCode",
  "claudeDesktop",
  "codex",
];

// Files in public/ sit under the base path when one is set.
const AGENT_LOGOS = `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/assets/agent-logos`;

/** Each tool's brand mark for the app; kept apart from the tool table, which the docs site copies as plain code. */
export const AGENT_TOOL_MARKS: Record<AgentTool, IconComponent> = {
  cursor: imageMark(`${AGENT_LOGOS}/cursor.png`, "CursorMark"),
  claudeCode: SiClaude,
  claudeDesktop: SiClaude,
  codex: SiOpenai,
};

/** isAgentTool narrows a stored value back to a tool, so a stale or edited value is ignored. */
export function isAgentTool(value: unknown): value is AgentTool {
  return typeof value === "string" && Object.hasOwn(AGENT_TOOLS, value);
}
