export const GATEWAY_MCP_TABS = {
  servers: "servers",
  virtualServers: "virtual-servers",
  policies: "policies",
} as const;

export type GatewayMcpTab =
  (typeof GATEWAY_MCP_TABS)[keyof typeof GATEWAY_MCP_TABS];

export const GATEWAY_MCP_DETAIL_TABS = {
  tools: "tools",
  connect: "connect",
  credentials: "credentials",
  settings: "settings",
} as const;

export type GatewayMcpDetailTab =
  (typeof GATEWAY_MCP_DETAIL_TABS)[keyof typeof GATEWAY_MCP_DETAIL_TABS];
