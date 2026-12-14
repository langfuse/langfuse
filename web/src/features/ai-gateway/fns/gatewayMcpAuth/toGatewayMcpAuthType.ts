import type {
  GatewayMcpAuthMethod,
  GatewayMcpCredentialScope,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function toGatewayMcpAuthType(params: {
  method: GatewayMcpAuthMethod;
  scope: GatewayMcpCredentialScope;
}): GatewayMcpAuthType {
  if (params.method === "NONE") return "NONE";
  return params.scope === "USER" ? "API_KEY_USER" : "API_KEY_SHARED";
}
