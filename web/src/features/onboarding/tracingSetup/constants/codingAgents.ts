import { SiClaude, SiOpenai } from "@langfuse/icons/si";

import type { BrandMark, CodeBlock, CodingAgent } from "../types";
import { AGENT_LOGOS } from "./codingAgentIcons";

type CodingAgentSetup = {
  name: string;
  mark: BrandMark;
  /** How the plugin gets installed, one or more blocks in order. */
  install: { blocks: CodeBlock[] };
  /** Where to enter the keys: a file, a command or a native form. */
  keysTarget:
    | { kind: "file"; path: string }
    | { kind: "command" }
    | { kind: "form" };
  /** The last step: what to do once the keys are in, and what then shows up. */
  finish: { title: string; line: string };
  docsHref: string;
};

export const CODING_AGENT_ORDER: CodingAgent[] = [
  "claudeCode",
  "codex",
  "cursor",
  "langdockCode",
  "openCode",
  "pi",
];

/** Each agent's install and key setup, as its own README and docs page describe them. */
export const CODING_AGENTS: Record<CodingAgent, CodingAgentSetup> = {
  claudeCode: {
    name: "Claude Code",
    mark: { kind: "icon", icon: SiClaude },
    install: {
      blocks: [
        {
          code: "claude plugin marketplace add langfuse/Claude-Observability-Plugin",
          language: "bash",
        },
      ],
    },
    keysTarget: { kind: "command" },
    finish: {
      title: "Restart Claude Code: sessions will appear here",
      line: "The plugin keeps the secret key in your system keychain. Your next session shows up within seconds.",
    },
    docsHref: "https://langfuse.com/integrations/developer-tools/claude-code",
  },
  codex: {
    name: "Codex",
    mark: { kind: "icon", icon: SiOpenai },
    install: {
      blocks: [
        {
          code: "codex plugin marketplace add langfuse/codex-observability-plugin",
          language: "bash",
        },
        {
          code: '[features]\nhooks = true\n\n[plugins."tracing@codex-observability-plugin"]\nenabled = true',
          language: "toml",
          file: "~/.codex/config.toml",
        },
      ],
    },
    keysTarget: { kind: "file", path: "~/.codex/langfuse.json" },
    finish: {
      title: "Restart Codex: sessions will appear here",
      line: "Trust the Langfuse hook when Codex asks. Your next session shows up within seconds.",
    },
    docsHref: "https://langfuse.com/integrations/developer-tools/codex",
  },
  cursor: {
    name: "Cursor",
    mark: {
      kind: "image",
      src: `${AGENT_LOGOS}/cursor.png`,
      fill: "tile",
      isDarkInk: false,
    },
    install: {
      blocks: [
        {
          code: "npm install -g @langfuse/cursor-observability-plugin",
          language: "bash",
        },
      ],
    },
    keysTarget: { kind: "command" },
    finish: {
      title: "Start a new chat in Cursor: chats will appear here",
      line: "Your next chat shows up within seconds.",
    },
    docsHref: "https://langfuse.com/integrations/developer-tools/cursor",
  },
  langdockCode: {
    name: "Langdock Code",
    mark: {
      kind: "image",
      src: `${AGENT_LOGOS}/langdock.svg`,
      fill: "inset",
      isDarkInk: true,
    },
    install: { blocks: [] },
    keysTarget: { kind: "form" },
    finish: {
      title: "Start a session in that environment",
      line: "Check for the Logging enabled badge in Langdock Code. After your first turn, look for a code-turn trace here.",
    },
    docsHref: "https://langfuse.com/integrations/developer-tools/langdock-code",
  },
  openCode: {
    name: "OpenCode",
    mark: {
      kind: "image",
      src: `${AGENT_LOGOS}/opencode.svg`,
      fill: "tile",
      isDarkInk: false,
    },
    install: {
      blocks: [
        {
          code: '{\n  "plugins": ["@langfuse/opencode-observability-plugin@latest"]\n}',
          language: "json",
          file: "opencode.json",
        },
      ],
    },
    keysTarget: {
      kind: "file",
      path: "~/.config/opencode/opencode-langfuse.json",
    },
    finish: {
      title: "Restart OpenCode: sessions will appear here",
      line: "Your next session shows up within seconds.",
    },
    docsHref: "https://langfuse.com/integrations/developer-tools/opencode",
  },
  pi: {
    name: "Pi",
    mark: {
      kind: "image",
      src: `${AGENT_LOGOS}/pi.svg`,
      fill: "inset",
      isDarkInk: true,
    },
    install: {
      blocks: [
        {
          code: "pi install npm:@langfuse/pi-observability-plugin",
          language: "bash",
        },
      ],
    },
    keysTarget: { kind: "file", path: "~/.pi/agent/langfuse.json" },
    finish: {
      title: "Start pi: sessions will appear here",
      line: "Your next session shows up within seconds.",
    },
    docsHref: "https://langfuse.com/integrations/developer-tools/pi-agent",
  },
};
