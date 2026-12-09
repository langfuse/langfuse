import type { AgentTool } from "../types";

type AgentToolInfo = {
  name: string;
  maxPromptLength: number;
  link: (encodedPrompt: string) => string;
};

export const AGENT_TOOLS: Record<AgentTool, AgentToolInfo> = {
  cursor: {
    name: "Cursor",
    maxPromptLength: 10_000,
    // Cursor decodes the whole link before it reads the prompt, so the prompt takes a second encoding (checked by
    // hand: once-encoded, "&y=2" cut the prompt off).
    link: (prompt) =>
      `cursor://anysphere.cursor-deeplink/prompt?text=${encodeURIComponent(prompt)}`,
  },
  claudeCode: {
    name: "Claude Code",
    // macOS types the command into a terminal, which cuts a line at 1,024 bytes without a warning.
    maxPromptLength: 1_000,
    link: (prompt) => `claude-cli://open?q=${prompt}`,
  },
  claudeDesktop: {
    name: "Claude Desktop",
    maxPromptLength: 14_000,
    link: (prompt) => `claude://code/new?q=${prompt}`,
  },
  codex: {
    name: "Codex",
    maxPromptLength: 10_000,
    link: (prompt) => `codex://new?prompt=${prompt}`,
  },
};

export const AGENT_TOOL_ORDER: AgentTool[] = [
  "cursor",
  "claudeCode",
  "claudeDesktop",
  "codex",
];
