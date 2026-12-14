import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export const GATEWAY_MCP_PROTOCOL_VERSION = "2026-07-28";

export type GatewayMcpAuthMethod = "NONE" | "API_KEY";

export type GatewayMcpCredentialScope = "SHARED" | "USER";

export type GatewayMcpAuthHeaderPreset = "bearer" | "custom";

export const GATEWAY_MCP_AUTH_METHOD_OPTIONS: ReadonlyArray<{
  value: GatewayMcpAuthMethod;
  label: string;
  description: string;
}> = [
  {
    value: "NONE",
    label: "Public",
    description: "Public server, no credentials sent.",
  },
  {
    value: "API_KEY",
    label: "API key",
    description: "Send a static token or custom header to the upstream server.",
  },
];

export const GATEWAY_MCP_CREDENTIAL_SCOPE_OPTIONS: ReadonlyArray<{
  value: GatewayMcpCredentialScope;
  label: string;
  description: string;
}> = [
  {
    value: "SHARED",
    label: "Shared by organization",
    description:
      "An admin enters one API key that the gateway injects for all users.",
  },
  {
    value: "USER",
    label: "Per user",
    description:
      "Each user enters their own API key in Connect before calling this server.",
  },
];

export const GATEWAY_MCP_AUTH_HEADER_PRESET_OPTIONS: ReadonlyArray<{
  value: GatewayMcpAuthHeaderPreset;
  label: string;
}> = [
  { value: "bearer", label: "Bearer token" },
  { value: "custom", label: "Custom header" },
];

export const GATEWAY_MCP_AUTH_LABELS: Record<GatewayMcpAuthType, string> = {
  NONE: "Public",
  API_KEY_SHARED: "API key (shared)",
  API_KEY_USER: "API key (per user)",
};

export const GATEWAY_MCP_CAPABILITY_LABELS: Record<
  GatewayMcpCapability,
  string
> = {
  TOOLS: "Tools",
  PROMPTS: "Prompts",
  RESOURCES: "Resources",
};

export const GATEWAY_MCP_CONNECT_CLIENTS = [
  { id: "claude-code", label: "Claude Code" },
  { id: "claude-desktop", label: "Claude Desktop" },
  { id: "cursor", label: "Cursor" },
  { id: "codex", label: "Codex" },
  { id: "vscode", label: "VS Code" },
  { id: "other", label: "Other / HTTP" },
] as const;

export type GatewayMcpConnectClient =
  (typeof GATEWAY_MCP_CONNECT_CLIENTS)[number]["id"];
