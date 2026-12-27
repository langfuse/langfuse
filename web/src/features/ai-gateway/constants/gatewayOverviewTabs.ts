export const GATEWAY_OVERVIEW_TABS = {
  llm: "llm",
  mcp: "mcp",
} as const;

export type GatewayOverviewTab =
  (typeof GATEWAY_OVERVIEW_TABS)[keyof typeof GATEWAY_OVERVIEW_TABS];
