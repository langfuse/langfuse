import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

export function buildGatewayMcpVirtualServerNewPath(
  organizationId: string,
): string {
  return `${buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.mcp)}/virtual/new`;
}
