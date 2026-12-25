import { useState } from "react";

import { type FilterState, type OrderByState } from "@langfuse/shared";
import { type ApiKeyScope } from "@langfuse/shared/src/db";

import useSessionStorage from "@/src/components/useSessionStorage";
import { api } from "@/src/utils/api";

const sortableColumns = ["name", "createdAt", "expiresAt"] as const;

/** useApiKeyListPage loads one sorted, filtered page of the org's keys in the scopes, returning to the first page when the filter changes */
export function useApiKeyListPage({
  orgId,
  scopes,
  searchQuery,
  filter,
  pageSizeKey,
}: {
  orgId: string;
  scopes: ApiKeyScope[];
  searchQuery: string | null;
  filter: FilterState;
  /** pageSizeKey keeps the table's page size per organization. */
  pageSizeKey: string;
}) {
  const [orderBy, setOrderBy] = useState<OrderByState>(null);
  const pagination = usePagination(
    `${pageSizeKey}_${orgId}_pageSize`,
    `${orgId}\0${searchQuery}\0${JSON.stringify(filter)}`,
  );
  const apiKeys = api.apiKeys.list.useQuery({
    orgId,
    scopes,
    filter,
    searchQuery,
    orderBy: toListOrderBy(orderBy),
    page: pagination.state.pageIndex,
    limit: pagination.state.pageSize,
  });

  return { apiKeys, orderBy, setOrderBy, pagination };
}

/** usePagination keeps the page size in session storage and returns to the first page when filterKey changes */
function usePagination(storageKey: string, filterKey: string) {
  const [pageSize, setPageSize] = useSessionStorage(storageKey, 10);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageIndexFilterKey, setPageIndexFilterKey] = useState(filterKey);
  if (pageIndexFilterKey !== filterKey) {
    setPageIndexFilterKey(filterKey);
    setPageIndex(0);
  }

  return {
    state: { pageIndex, pageSize },
    onChange: (state: { pageIndex: number; pageSize: number }) => {
      setPageIndex(state.pageIndex);
      setPageSize(state.pageSize);
    },
  };
}

/** toListOrderBy keeps a sort on a column the list can sort by */
function toListOrderBy(orderBy: OrderByState) {
  if (!orderBy || !isSortableColumn(orderBy.column)) return null;
  return { column: orderBy.column, order: orderBy.order };
}

/** isSortableColumn reports whether the list can sort by the column */
function isSortableColumn(column: string): column is SortableColumn {
  return sortableColumns.some((sortable) => sortable === column);
}

type SortableColumn = (typeof sortableColumns)[number];
