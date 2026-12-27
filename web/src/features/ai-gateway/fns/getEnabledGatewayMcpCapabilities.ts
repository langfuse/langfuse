import { GATEWAY_MCP_CAPABILITIES } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpCapability } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function getEnabledGatewayMcpCapabilities(
  disabledCapabilities: readonly GatewayMcpCapability[],
): GatewayMcpCapability[] {
  const disabled = new Set(disabledCapabilities);
  return GATEWAY_MCP_CAPABILITIES.filter(
    (capability) => !disabled.has(capability),
  );
}
