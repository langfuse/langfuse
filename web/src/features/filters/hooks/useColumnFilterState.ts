import { type FilterState } from "@langfuse/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import Router, { useRouter } from "next/router";
import { useQueryParam, JsonParam, withDefault } from "use-query-params";

type ColumnFilters = Record<string, FilterState>;
type Edit = {
  path: string;
  filters: ColumnFilters;
  encoded: string;
  settled: boolean;
};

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
  const [pendingEdit, setPendingEdit] = useState<Edit>();
  const latestEdit = useRef<Edit | undefined>(undefined);
  const queuedWrite = useRef<Edit | undefined>(undefined);
  const writing = useRef(false);
  const columnFiltersState =
    pendingEdit?.filters ?? (urlFilters as ColumnFilters);

  useEffect(() => {
    const reset = () => {
      latestEdit.current = undefined;
      queuedWrite.current = undefined;
      setPendingEdit(undefined);
    };
    reset();
    window.addEventListener("popstate", reset);
    return () => {
      latestEdit.current = undefined;
      queuedWrite.current = undefined;
      window.removeEventListener("popstate", reset);
    };
  }, [path]);

  useEffect(() => {
    if (
      pendingEdit?.settled &&
      pendingEdit.encoded === JSON.stringify(urlFilters)
    ) {
      if (latestEdit.current === pendingEdit) latestEdit.current = undefined;
      setPendingEdit((current) =>
        current === pendingEdit ? undefined : current,
      );
    }
  }, [urlFilters, pendingEdit]);

  const updateColumnFilters = (columnId: string, filters: FilterState) => {
    if (!router.isReady) return;
    const current = latestEdit.current;
    const nextFilters = {
      ...(current?.path === path ? current.filters : columnFiltersState),
      [columnId]: filters,
    };
    if (filters.length === 0) delete nextFilters[columnId];
    const edit = {
      path,
      filters: nextFilters,
      encoded: JSON.stringify(nextFilters),
      settled: false,
    };
    latestEdit.current = edit;
    queuedWrite.current = edit;
    setPendingEdit(edit);
    if (writing.current) return;
    writing.current = true;

    (async () => {
      try {
        while (queuedWrite.current) {
          const next = queuedWrite.current;
          queuedWrite.current = undefined;
          let succeeded = false;
          if (Router.asPath.split(/[?#]/, 1)[0] === next.path) {
            succeeded = Router.query.columnFilters === next.encoded;
            if (!succeeded) {
              succeeded = await Router.replace(
                {
                  pathname: Router.pathname,
                  query: { ...Router.query, columnFilters: next.encoded },
                  hash: Router.asPath.split("#")[1],
                },
                undefined,
                { shallow: true, scroll: false },
              ).catch(() => false);
            }
          }
          if (latestEdit.current === next) {
            const settled = succeeded ? { ...next, settled: true } : undefined;
            latestEdit.current = settled;
            setPendingEdit((current) => (current === next ? settled : current));
          }
        }
      } finally {
        writing.current = false;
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
