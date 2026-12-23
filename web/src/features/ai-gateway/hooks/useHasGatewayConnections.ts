import { gatewayConnectionsPageSize } from "@/src/features/ai-gateway/constants/gatewayConnectionsPageSize";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { api } from "@/src/utils/api";

/**
 * Whether the organization has a provider connection. Managers also see
 * connections in error, so those count for them; members only see enabled ones.
 * Undefined while loading, and true when the viewer cannot check it.
 */
export function useHasGatewayConnections(
  organizationId: string | undefined,
): boolean | undefined {
  const { canManageGateway, showModels, showNotDeployedNotice } =
    useGatewaySettingsAccess(organizationId);
  const canReadConnections =
    organizationId !== undefined && showModels && !showNotDeployedNotice;
  const managerQuery = api.aiGateway.listConnections.useInfiniteQuery(
    { orgId: organizationId ?? "", limit: gatewayConnectionsPageSize },
    {
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      enabled: canReadConnections && canManageGateway,
    },
  );
  const memberQuery = api.aiGateway.listModelConnections.useQuery(
    { orgId: organizationId ?? "" },
    { enabled: canReadConnections && !canManageGateway },
  );

  if (!canReadConnections) return true;
  const connections = canManageGateway
    ? managerQuery.data?.pages[0]?.data
    : memberQuery.data;
  if (connections) return connections.length > 0;
  const { isError } = canManageGateway ? managerQuery : memberQuery;
  return isError ? true : undefined;
}
