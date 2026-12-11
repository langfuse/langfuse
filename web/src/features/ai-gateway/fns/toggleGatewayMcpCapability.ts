import { GATEWAY_MCP_CAPABILITIES } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpCapability } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function toggleGatewayMcpCapability(
  disabledCapabilities: readonly GatewayMcpCapability[],
  capability: GatewayMcpCapability,
): GatewayMcpCapability[] {
  const disabled = new Set(disabledCapabilities);
  if (disabled.has(capability)) {
    disabled.delete(capability);
  } else {
    disabled.add(capability);
  }
  return GATEWAY_MCP_CAPABILITIES.filter((item) => disabled.has(item));
}
