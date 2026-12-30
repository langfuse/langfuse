export type GatewayMcpToolType =
  | "read_only"
  | "write"
  | "destructive"
  | "unspecified";

export type GatewayMcpToolParameter = {
  name: string;
  type: string | null;
  description: string | null;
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
