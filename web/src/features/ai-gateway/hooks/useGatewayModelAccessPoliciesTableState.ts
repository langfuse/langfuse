import { useGatewayOrgTableControls } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import { getGatewayModelAccessPoliciesTableStore } from "@/src/features/ai-gateway/stores/gatewayModelAccessPoliciesTableStores";
import { api } from "@/src/utils/api";

export function useGatewayModelAccessPoliciesTableState(
  organizationId: string,
) {
  const store = getGatewayModelAccessPoliciesTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const policies = api.aiGateway.modelAccessPolicies.list.useQuery(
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
    policies,
    selectionStore: controls.selectionStore,
    matching: controls.matching,
    clearSelection: controls.clearSelection,
    clampPageAfterDelete: (deletedCount: number) =>
      controls.clampPageAfterDelete(policies.data?.totalCount, deletedCount),
    toggleRow: controls.toggleRow,
    search: controls.search,
    pagination: controls.pagination,
  };
}
