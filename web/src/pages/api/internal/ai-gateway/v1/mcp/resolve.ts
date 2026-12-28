import { withGatewayMcpResolveSignatureVerification } from "@/src/features/ai-gateway/server/auth/gatewayRequestSignatureVerifier";
import { gatewayMcpResolveApiHandler } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveApiHandler";

export default withGatewayMcpResolveSignatureVerification(
  gatewayMcpResolveApiHandler,
);

export const config = {
  api: {
    bodyParser: false,
  },
};
