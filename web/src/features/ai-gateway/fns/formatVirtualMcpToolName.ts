import { GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR } from "@/src/features/ai-gateway/constants/gatewayMcpServers";

export function formatVirtualMcpToolName(
  sourceServerName: string,
  toolName: string,
): string {
  return `${sourceServerName}${GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR}${toolName}`;
}
