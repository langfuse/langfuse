import { api } from "@/src/utils/api";

export function useGatewayMcpAccessCatalog(
  organizationId: string,
  options?: { enabled?: boolean },
) {
  return api.aiGateway.mcpAccessPolicies.listCatalog.useQuery(
    { orgId: organizationId },
    {
      enabled: Boolean(organizationId) && (options?.enabled ?? true),
      staleTime: 60_000,
    },
  );
}
