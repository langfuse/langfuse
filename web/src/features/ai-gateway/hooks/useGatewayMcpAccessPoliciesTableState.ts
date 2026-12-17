import {
  keepPreviousOrgTableData,
  useGatewayOrgTableControls,
} from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import { getGatewayMcpAccessPoliciesTableStore } from "@/src/features/ai-gateway/stores/gatewayMcpAccessPoliciesTableStores";
import { api } from "@/src/utils/api";

export function useGatewayMcpAccessPoliciesTableState(organizationId: string) {
  const store = getGatewayMcpAccessPoliciesTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const policies = api.aiGateway.mcpAccessPolicies.list.useQuery(
    {
      orgId: organizationId,
      searchQuery: controls.trimmedSearch,
      page: controls.pagination.state.pageIndex,
      limit: controls.pagination.state.pageSize,
    },
    { placeholderData: keepPreviousOrgTableData(organizationId) },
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
