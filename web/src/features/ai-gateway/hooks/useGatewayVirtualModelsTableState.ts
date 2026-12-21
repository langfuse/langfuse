import { useGatewayOrgTableControls } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import { getGatewayVirtualModelsTableStore } from "@/src/features/ai-gateway/stores/gatewayVirtualModelsTableStores";
import { api } from "@/src/utils/api";

export function useGatewayVirtualModelsTableState(organizationId: string) {
  const store = getGatewayVirtualModelsTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const virtualModels = api.aiGateway.virtualModels.list.useQuery(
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
    virtualModels,
    clampPageAfterDelete: (deletedCount: number) =>
      controls.clampPageAfterDelete(
        virtualModels.data?.totalCount,
        deletedCount,
      ),
    search: controls.search,
    pagination: controls.pagination,
  };
}
