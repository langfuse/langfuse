import { useMemo } from "react";
import { useStore } from "zustand";

import { getGatewayModelAccessPoliciesTableStore } from "@/src/features/ai-gateway/stores/gatewayModelAccessPoliciesTableStores";
import { api } from "@/src/utils/api";

export function useGatewayModelAccessPoliciesTableState(
  organizationId: string,
) {
  const store = getGatewayModelAccessPoliciesTableStore(organizationId);
  const state = useStore(store);
  const { searchQuery, pagination, selectionStore } = state;
  const trimmedSearch = searchQuery.trim() || undefined;

  const policies = api.aiGateway.modelAccessPolicies.list.useQuery(
    {
      orgId: organizationId,
      searchQuery: trimmedSearch,
      page: pagination.pageIndex,
      limit: pagination.pageSize,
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

  const { clearSelection, toggleRow: setRowSelected } =
    selectionStore.getState().actions;
  const update = (changes: Partial<typeof state>) => {
    clearSelection();
    store.setState(changes);
  };

  const clampPageAfterDelete = (deletedCount: number) => {
    const remaining = Math.max(
      0,
      (policies.data?.totalCount ?? 0) - deletedCount,
    );
    const maxPage =
      remaining === 0 ? 0 : Math.floor((remaining - 1) / pagination.pageSize);
    if (pagination.pageIndex > maxPage) {
      store.setState({ pagination: { ...pagination, pageIndex: maxPage } });
    }
  };

  const matching = useMemo(
    () => ({
      type: "matching" as const,
      searchQuery: trimmedSearch,
    }),
    [trimmedSearch],
  );

  return {
    policies,
    selectionStore,
    matching,
    clearSelection,
    clampPageAfterDelete,
    toggleRow: (rowId: string) =>
      setRowSelected(rowId, !selectionStore.getState().rowSelection[rowId]),
    search: {
      value: searchQuery,
      onChange: (value: string) =>
        update({ searchQuery: value, pagination: firstPage(pagination) }),
    },
    pagination: {
      state: pagination,
      onChange: (value: typeof pagination) => update({ pagination: value }),
    },
  };
}

function firstPage(pagination: { pageIndex: number; pageSize: number }) {
  return { ...pagination, pageIndex: 0 };
}
