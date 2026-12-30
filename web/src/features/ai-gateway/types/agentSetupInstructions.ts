import type { GatewayApiFamily } from "@/src/features/ai-gateway/types/gatewayProvider";

/** What the snippets are rendered from; the secret key is deliberately not part of it. */
export type AgentSetupContext = {
  /** Gateway origin without a path, e.g. `https://gateway.staging.langfuse.com`. */
  gatewayOrigin: string;
  /** API families an agent client can use through an enabled connection; the OpenAI family needs the Responses API. */
  providers: GatewayApiFamily[];
  /** API families served by an enabled connection over any of their routes. */
  apiProviders: GatewayApiFamily[];
  /** Gateway MCP server names accessible to the caller or key. */
  mcpServers?: readonly string[];
};

export type AgentSetupDownload = {
  filename: string;
  label: string;
  content: string;
  mimeType: string;
  /** Shown when the downloaded file includes the freshly created key in plain text. */
  secretKeyWarning?: string;
  /** Shown when the downloaded file carries the key placeholder. */
  placeholderWarning?: string;
  /** Optional checkbox (checked by default) that switches the downloaded file to `uncheckedContent` when unticked. */
  toggle?: {
    label: string;
    uncheckedContent: string;
  };
};

export type AgentSetupStep = {
  title: string;
  description?: string;
  /** External docs link shown after the description. */
  link?: { label: string; href: string };
} & (
  | {
      language: "sh" | "toml" | "json" | "text";
      code: string;
      download?: never;
    }
  | {
      language?: never;
      code?: never;
      download: AgentSetupDownload;
    }
  /** A step done in a settings UI, with nothing to paste or download. */
  | { language?: never; code?: never; download?: never }
);

export type AgentSetupInstructions = {
  id:
    | "api"
    | "claude-desktop"
    | "claude-code"
    | "codex"
    | "opencode"
    | "copilot-cli"
    | "copilot-desktop";
  label: string;
  /** First line of the "Copy for agent" Markdown. */
  heading: string;
  summary: string;
  docsUrl: string;
  /** Set when the organization lacks a provider connection the tool needs. */
  warning?: string;
  steps: AgentSetupStep[];
  /** Collapsed alternative instructions when the primary setup flow is unavailable. */
  fallback?: {
    expandLabel: string;
    collapseLabel: string;
    steps: AgentSetupStep[];
  };
};
