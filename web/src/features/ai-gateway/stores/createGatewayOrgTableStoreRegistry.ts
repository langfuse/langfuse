import { createStore, type StoreApi } from "zustand/vanilla";

import { createTableSelectionStore } from "@/src/components/table/table-selection-store";

export type GatewayOrgTableStoreState = {
  searchQuery: string;
  pagination: { pageIndex: number; pageSize: number };
  selectionStore: ReturnType<typeof createTableSelectionStore>;
};

/** Per-organization Zustand store registry for paginated, searchable, selectable gateway tables. */
export function createGatewayOrgTableStoreRegistry(defaultPageSize: number) {
  const stores = new Map<string, StoreApi<GatewayOrgTableStoreState>>();
  return function getStore(organizationId: string) {
    const existing = stores.get(organizationId);
    if (existing) return existing;
    const store = createStore<GatewayOrgTableStoreState>(() => ({
      searchQuery: "",
      pagination: { pageIndex: 0, pageSize: defaultPageSize },
      selectionStore: createTableSelectionStore(),
    }));
    stores.set(organizationId, store);
    return store;
  };
}
