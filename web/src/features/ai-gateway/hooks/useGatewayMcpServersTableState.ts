import { useGatewayOrgTableControls } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import { getGatewayMcpServersTableStore } from "@/src/features/ai-gateway/stores/gatewayMcpServersTableStores";
import { api } from "@/src/utils/api";

export function useGatewayMcpServersTableState(organizationId: string) {
  const store = getGatewayMcpServersTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const servers = api.aiGateway.mcp.list.useQuery(
    {
      orgId: organizationId,
      searchQuery: controls.trimmedSearch,
      page: controls.pagination.state.pageIndex,
      limit: controls.pagination.state.pageSize,
    },
    {
      placeholderData: (previousData, previousQuery) => {
        const previousInput = previousQuery?.queryKey[1] as
          | { input?: { orgId?: string } }
          | undefined;
        return previousInput?.input?.orgId === organizationId
          ? previousData
          : undefined;
      },
    },
  );

  return {
    servers,
    clampPageAfterDelete: (deletedCount: number) =>
      controls.clampPageAfterDelete(servers.data?.totalCount, deletedCount),
    search: controls.search,
    pagination: controls.pagination,
  };
}
