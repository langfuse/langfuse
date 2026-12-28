import { useCallback, useMemo, useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { StringParam, useQueryParam } from "use-query-params";
import {
  DASHBOARD_FILTER_QUERY_PARAM,
  dashboardFilterQueryForUpdate,
  resolveDashboardFilters,
} from "@/src/features/dashboard/lib/dashboardUrlFilters";

const EMPTY_FILTERS: FilterState = [];

type PendingQuery = { query: string | null };

/**
 * Dashboard detail filters, shared through the same `filter` query param as
 * other views. Saved filters apply only when that param is absent. Edits
 * replace the current history entry so a copied URL matches the view without
 * a new entry per change. Home and the legacy dashboard cards do not use this.
 */
export function useDashboardUrlFilters(savedFilters: FilterState | undefined): {
  currentFilters: FilterState;
  setCurrentFilters: (filters: FilterState) => void;
  clearUrlOverride: () => void;
} {
  const [urlQuery, setUrlQuery] = useQueryParam(
    DASHBOARD_FILTER_QUERY_PARAM,
    StringParam,
  );
  // The router applies the write after this turn. Hold the requested value so
  // the control does not paint the previous URL and then jump.
  const [pending, setPending] = useState<PendingQuery | null>(null);
  const urlValue = urlQuery ?? null;
  const pendingCaughtUp = pending !== null && urlValue === pending.query;
  if (pendingCaughtUp) setPending(null);

  const effectiveQuery =
    pendingCaughtUp || pending === null ? urlValue : pending.query;
  const currentFilters = useMemo(() => {
    const resolved = resolveDashboardFilters(
      effectiveQuery === null ? undefined : effectiveQuery,
      savedFilters,
    );
    return resolved.status === "ready" ? resolved.filters : EMPTY_FILTERS;
  }, [effectiveQuery, savedFilters]);

  const writeQuery = useCallback(
    (query: string | null) => {
      setPending({ query });
      setUrlQuery(query, "replaceIn");
    },
    [setUrlQuery],
  );

  const setCurrentFilters = useCallback(
    (next: FilterState) => {
      const update = dashboardFilterQueryForUpdate(next, savedFilters);
      if (update.dropped > 0) {
        console.warn(
          `Dashboard filters exceed the URL budget; omitted ${update.dropped} filter(s) from the link.`,
        );
      }
      writeQuery(update.value);
    },
    [savedFilters, writeQuery],
  );

  const clearUrlOverride = useCallback(() => {
    writeQuery(null);
  }, [writeQuery]);

  return { currentFilters, setCurrentFilters, clearUrlOverride };
}
