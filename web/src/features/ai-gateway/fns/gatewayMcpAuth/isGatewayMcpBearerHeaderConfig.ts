import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";

export function isGatewayMcpBearerHeaderConfig(params: {
  headerName: string | null | undefined;
  headerPrefix: string | null | undefined;
}) {
  return (
    (params.headerName?.trim().toLowerCase() ?? "") ===
      GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME.toLowerCase() &&
    (params.headerPrefix?.trim() ?? "") ===
      GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX
  );
}
