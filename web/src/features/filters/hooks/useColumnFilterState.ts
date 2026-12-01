import { type FilterState } from "@langfuse/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import Router, { useRouter } from "next/router";
import { useQueryParam, JsonParam, withDefault } from "use-query-params";

type ColumnFilters = Record<string, FilterState>;

const columnFiltersParam = withDefault(JsonParam, {} as ColumnFilters);

/**
 * Hook for managing per-column filter state with URL persistence
 * Uses JsonParam for automatic JSON encoding/decoding
 * Similar to existing useQueryFilterState but for multiple runs
 */
export const useColumnFilterState = () => {
  // Use JsonParam for automatic JSON encoding/decoding of complex objects
  const [urlFilters] = useQueryParam("columnFilters", columnFiltersParam);
  const router = useRouter();
  const path = router.asPath.split(/[?#]/, 1)[0];
  const [pendingFilters, setPendingFilters] = useState<ColumnFilters>();
  const latestEdit = useRef<{ path: string; filters: ColumnFilters }>(
    undefined,
  );
  const queuedWrite = useRef<typeof latestEdit.current>(undefined);
  const writing = useRef(false);
  const columnFiltersState = pendingFilters ?? (urlFilters as ColumnFilters);

  useEffect(() => {
    const reset = () => {
      latestEdit.current = undefined;
      queuedWrite.current = undefined;
      setPendingFilters(undefined);
    };
    reset();
    window.addEventListener("popstate", reset);
    return () => {
      latestEdit.current = undefined;
      queuedWrite.current = undefined;
      window.removeEventListener("popstate", reset);
    };
  }, [path]);

  const updateColumnFilters = (columnId: string, filters: FilterState) => {
    if (!router.isReady) return;
    const current = latestEdit.current;
    const nextFilters = {
      ...(current?.path === path ? current.filters : columnFiltersState),
      [columnId]: filters,
    };
    if (filters.length === 0) delete nextFilters[columnId];
    const edit = { path, filters: nextFilters };
    latestEdit.current = edit;
    queuedWrite.current = edit;
    setPendingFilters(nextFilters);
    if (writing.current) return;
    writing.current = true;

    (async () => {
      try {
        while (queuedWrite.current) {
          const next = queuedWrite.current;
          queuedWrite.current = undefined;
          if (Router.asPath.split(/[?#]/, 1)[0] !== next.path) continue;
          const encoded = JSON.stringify(next.filters);
          if (Router.query.columnFilters === encoded) continue;
          try {
            await Router.replace(
              {
                pathname: Router.pathname,
                query: { ...Router.query, columnFilters: encoded },
                hash: Router.asPath.split("#")[1],
              },
              undefined,
              { shallow: true, scroll: false },
            );
          } catch {
            // A failed write must not block a newer edit.
          }
        }
      } finally {
        writing.current = false;
        latestEdit.current = undefined;
        setPendingFilters(undefined);
      }
    })();
  };

  const getFiltersForColumnById = (columnId: string): FilterState => {
    return columnFiltersState?.[columnId] ?? [];
  };

  const columnFilterList = useMemo(
    () =>
      Object.entries(columnFiltersState)
        .filter(([, filters]) => filters.length > 0)
        .map(([runId, filters]) => ({ runId, filters })),
    [columnFiltersState],
  );

  return {
    columnFilters: columnFiltersState,
    updateColumnFilters,
    getFiltersForColumnById,
    columnFilterList,
  } as const;
};
