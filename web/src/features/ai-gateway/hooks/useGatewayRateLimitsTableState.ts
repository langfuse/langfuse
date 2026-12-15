import { useGatewayOrgTableControls } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import { getGatewayRateLimitsTableStore } from "@/src/features/ai-gateway/stores/gatewayRateLimitsTableStores";
import { api } from "@/src/utils/api";

export function useGatewayRateLimitsTableState(organizationId: string) {
  const store = getGatewayRateLimitsTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const rateLimits = api.aiGateway.rateLimits.list.useQuery(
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
    rateLimits,
    selectionStore: controls.selectionStore,
    matching: controls.matching,
    clearSelection: controls.clearSelection,
    clampPageAfterDelete: (deletedCount: number) =>
      controls.clampPageAfterDelete(rateLimits.data?.totalCount, deletedCount),
    toggleRow: controls.toggleRow,
    search: controls.search,
    pagination: controls.pagination,
  };
}
