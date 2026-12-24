import { useGatewayOrgTableControls } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableControls";
import {
  getGatewayMcpServersTableStore,
  getGatewayMcpVirtualServersTableStore,
} from "@/src/features/ai-gateway/stores/gatewayMcpServersTableStores";
import type { GatewayMcpServerType } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { api } from "@/src/utils/api";

/**
 * The MCP servers table's query and selection, shared with the calls chart so
 * selected rows filter or break down the chart. Selection clears when search or
 * pagination changes so it never outlives the listed rows.
 */
export function useGatewayMcpServersTableState(
  organizationId: string,
  type: GatewayMcpServerType = "REMOTE",
) {
  const store =
    type === "VIRTUAL"
      ? getGatewayMcpVirtualServersTableStore(organizationId)
      : getGatewayMcpServersTableStore(organizationId);
  const controls = useGatewayOrgTableControls(store);

  const servers = api.aiGateway.mcp.list.useQuery(
    {
      orgId: organizationId,
      type,
      searchQuery: controls.trimmedSearch,
      page: controls.pagination.state.pageIndex,
      limit: controls.pagination.state.pageSize,
    },
    {
      placeholderData: (previousData, previousQuery) => {
        const previousInput = previousQuery?.queryKey[1] as
          | { input?: { orgId?: string; type?: GatewayMcpServerType } }
          | undefined;
        return previousInput?.input?.orgId === organizationId &&
          previousInput?.input?.type === type
          ? previousData
          : undefined;
      },
    },
  );

  return {
    type,
    servers,
    selectionStore: controls.selectionStore,
    matching: controls.matching,
    clearSelection: controls.clearSelection,
    clampPageAfterDelete: (deletedCount: number) =>
      controls.clampPageAfterDelete(servers.data?.totalCount, deletedCount),
    toggleRow: controls.toggleRow,
    search: controls.search,
    pagination: controls.pagination,
  };
}
