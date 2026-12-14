import type {
  GatewayMcpAuthMethod,
  GatewayMcpCredentialScope,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function fromGatewayMcpAuthType(authType: GatewayMcpAuthType): {
  method: GatewayMcpAuthMethod;
  scope: GatewayMcpCredentialScope;
} {
  switch (authType) {
    case "NONE":
      return { method: "NONE", scope: "SHARED" };
    case "API_KEY_SHARED":
      return { method: "API_KEY", scope: "SHARED" };
    case "API_KEY_USER":
      return { method: "API_KEY", scope: "USER" };
  }
}
