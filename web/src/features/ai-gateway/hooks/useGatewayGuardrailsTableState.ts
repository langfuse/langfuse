import { useGatewayOrgTableControls } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import { getGatewayGuardrailsTableStore } from "@/src/features/ai-gateway/stores/gatewayGuardrailsTableStores";
import { api } from "@/src/utils/api";

/**
 * The guardrails table's query and selection, shared with the flagged-requests
 * chart so selected rows filter or break down the chart. Selection clears when
 * search or pagination changes so it never outlives the listed rows.
 */
export function useGatewayGuardrailsTableState(organizationId: string) {
  const store = getGatewayGuardrailsTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const guardrails = api.aiGateway.guardrails.list.useQuery(
    {
      orgId: organizationId,
      searchQuery: controls.trimmedSearch,
      page: controls.pagination.state.pageIndex,
      limit: controls.pagination.state.pageSize,
    },
    {
      // Keep prior rows/counts when paging, searching, or resizing within the
      // same org so the page never unmounts back to the initial skeleton.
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
    guardrails,
    selectionStore: controls.selectionStore,
    matching: controls.matching,
    clearSelection: controls.clearSelection,
    clampPageAfterDelete: (deletedCount: number) =>
      controls.clampPageAfterDelete(guardrails.data?.totalCount, deletedCount),
    toggleRow: controls.toggleRow,
    search: controls.search,
    pagination: controls.pagination,
  };
}
