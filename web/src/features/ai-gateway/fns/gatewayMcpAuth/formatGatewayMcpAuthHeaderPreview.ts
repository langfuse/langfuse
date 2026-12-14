import { GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME } from "@/src/features/ai-gateway/constants/gatewayMcpServers";

export function formatGatewayMcpAuthHeaderPreview(params: {
  headerName: string | null | undefined;
  headerPrefix: string | null | undefined;
}) {
  const name =
    params.headerName?.trim() || GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME;
  const prefix = params.headerPrefix?.trim() ?? "";
  const maskedValue = prefix ? `${prefix} ••••••••` : "••••••••";
  return `${name}: ${maskedValue}`;
}
