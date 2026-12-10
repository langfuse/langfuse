import { useMemo } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";

import type { GatewayOrgTableStoreState } from "@/src/features/ai-gateway/stores/createGatewayOrgTableStoreRegistry";

/** Shared search, pagination, row-selection, and post-delete page clamping for org-scoped gateway tables. */
export function useGatewayOrgTableControls(
  store: StoreApi<GatewayOrgTableStoreState>,
) {
  const state = useStore(store);
  const { searchQuery, pagination, selectionStore } = state;
  const trimmedSearch = searchQuery.trim() || undefined;

  const { clearSelection, toggleRow: setRowSelected } =
    selectionStore.getState().actions;
  const update = (changes: Partial<GatewayOrgTableStoreState>) => {
    clearSelection();
    store.setState(changes);
  };

  const clampPageAfterDelete = (
    totalCount: number | undefined,
    deletedCount: number,
  ) => {
    const remaining = Math.max(0, (totalCount ?? 0) - deletedCount);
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
    trimmedSearch,
    selectionStore,
    matching,
    clearSelection,
    clampPageAfterDelete,
    toggleRow: (rowId: string) =>
      setRowSelected(rowId, !selectionStore.getState().rowSelection[rowId]),
    search: {
      value: searchQuery,
      onChange: (value: string) =>
        update({
          searchQuery: value,
          pagination: { ...pagination, pageIndex: 0 },
        }),
    },
    pagination: {
      state: pagination,
      onChange: (value: typeof pagination) => update({ pagination: value }),
    },
  };
}
