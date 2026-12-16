import { api } from "@/src/utils/api";

/** Invalidates all queries that depend on an organization's MCP access policies. */
export function useInvalidateGatewayMcpAccessPolicies(organizationId: string) {
  const utils = api.useUtils();
  return async () => {
    await Promise.all([
      utils.aiGateway.mcpAccessPolicies.list.invalidate({
        orgId: organizationId,
      }),
      utils.aiGateway.mcpAccessPolicies.listMatching.invalidate({
        orgId: organizationId,
      }),
    ]);
  };
}
