import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export const GATEWAY_MCP_PROTOCOL_VERSION = "2026-07-28";
export const GATEWAY_MCP_LEGACY_PROTOCOL_VERSION = "2025-11-25";

export const GATEWAY_MCP_AUTH_LABELS: Record<GatewayMcpAuthType, string> = {
  NONE: "None",
  API_KEY_SHARED: "Shared API key",
  API_KEY_USER: "Per-user API key",
  OAUTH_USER: "Per-user OAuth",
  OAUTH_CLIENT_CREDENTIALS: "Shared OAuth",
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

export function formatDeleteGatewayMcpServerText(serverName: string): string {
  return `Delete the "${serverName}" MCP server? Clients pointed at its gateway endpoint will immediately fail until a server with the same name is recreated.`;
}

export function formatDeleteGatewayMcpVirtualServerText(
  serverName: string,
): string {
  return `Delete the "${serverName}" virtual MCP server? Clients pointed at its gateway endpoint will immediately fail until a server with the same name is recreated.`;
}
