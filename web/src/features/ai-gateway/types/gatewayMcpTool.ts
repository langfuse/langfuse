export type GatewayMcpToolType =
  | "read_only"
  | "write"
  | "destructive"
  | "unspecified";

export type GatewayMcpToolParameter = {
  name: string;
  required: boolean;
};

export type GatewayMcpTool = {
  name: string;
  description: string | null;
  type: GatewayMcpToolType;
  parameters: GatewayMcpToolParameter[];
};

export type GatewayMcpToolsResult = {
  tools: GatewayMcpTool[];
  syncedAt: string | null;
  error: string | null;
};
