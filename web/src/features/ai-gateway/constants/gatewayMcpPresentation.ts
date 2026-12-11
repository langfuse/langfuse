import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export const GATEWAY_MCP_PROTOCOL_VERSION = "2026-07-28";

export const GATEWAY_MCP_AUTH_METHODS: ReadonlyArray<{
  value: GatewayMcpAuthType;
  label: string;
  description: string;
}> = [
  {
    value: "NONE",
    label: "Public",
    description: "Public server, no credentials sent.",
  },
];

export const GATEWAY_MCP_AUTH_LABELS: Record<GatewayMcpAuthType, string> = {
  NONE: "Public",
};

export const GATEWAY_MCP_CAPABILITY_LABELS: Record<
  GatewayMcpCapability,
  string
> = {
  TOOLS: "Tools",
  PROMPTS: "Prompts",
  RESOURCES: "Resources",
  ELICITATION: "Elicitation",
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
