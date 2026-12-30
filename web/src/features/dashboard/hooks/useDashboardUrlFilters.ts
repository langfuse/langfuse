import { useCallback, useEffect, useMemo, useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { StringParam, useQueryParam } from "use-query-params";
import {
  DASHBOARD_FILTER_QUERY_PARAM,
  dashboardFilterQueryForUpdate,
  resolveDashboardFilters,
} from "@/src/features/dashboard/lib/dashboardUrlFilters";

const EMPTY_FILTERS: FilterState = [];

type PendingQuery = {
  /** Full view encoding. `null` means "use the saved filters". */
  source: string | null;
  /** Param the router should show once the write lands. */
  url: string | null;
};

type StoredQuery = { key: string; query: string };

function sessionKey(projectId: string, dashboardId: string): string {
  return `dashboard-filter-query-${projectId}-${dashboardId}`;
}

function readSession(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch (error) {
    console.warn("Error reading dashboard filters from session storage", error);
    return "";
  }
}

function writeSession(key: string, query: string) {
  if (typeof window === "undefined") return;
  try {
    if (query) sessionStorage.setItem(key, query);
    else sessionStorage.removeItem(key);
  } catch (error) {
    console.warn("Error writing dashboard filters to session storage", error);
  }
}

/**
 * Dashboard detail filters, shared through the same `filter` query param as
 * other views. Saved filters apply only when that param is absent and this
 * tab has no oversized view stored. Edits replace the current history entry.
 * A view that does not fit in the URL stays on screen (and in session
 * storage) so Save persists the full set; the link omits it. Home and the
 * legacy dashboard cards do not use this.
 */
export function useDashboardUrlFilters(
  savedFilters: FilterState | undefined,
  scope: { projectId: string; dashboardId: string },
): {
  currentFilters: FilterState;
  setCurrentFilters: (filters: FilterState) => void;
  clearUrlOverride: () => void;
} {
  const storageKey = sessionKey(scope.projectId, scope.dashboardId);
  const [urlQuery, setUrlQuery] = useQueryParam(
    DASHBOARD_FILTER_QUERY_PARAM,
    StringParam,
  );
  // Empty until after mount so the server render and the first client render
  // agree. Session storage then restores an oversized view the URL cannot hold.
  const [stored, setStored] = useState<StoredQuery>({
    key: storageKey,
    query: "",
  });
  if (stored.key !== storageKey) {
    setStored({ key: storageKey, query: "" });
  }
  const storedQuery = stored.key === storageKey ? stored.query : "";

  // Session storage is the copy of a view the URL cannot hold. An explicit
  // `filter` param replaces it, so deleting that param falls back to saved
  // filters instead of restoring the previous oversized view.
  useEffect(() => {
    if (typeof urlQuery === "string") {
      writeSession(storageKey, "");
      setStored({ key: storageKey, query: "" });
      return;
    }
    setStored({ key: storageKey, query: readSession(storageKey) });
  }, [storageKey, urlQuery]);

  // The router applies the write after this turn. Hold the requested value so
  // the control does not paint the previous URL and then jump.
  const [pending, setPending] = useState<PendingQuery | null>(null);
  const urlValue = urlQuery ?? null;
  const pendingCaughtUp = pending !== null && urlValue === pending.url;
  if (pendingCaughtUp) setPending(null);

  const activePending = pendingCaughtUp ? null : pending;
  let effectiveQuery: string | undefined;
  if (activePending !== null) {
    effectiveQuery = activePending.source ?? undefined;
  } else if (typeof urlQuery === "string") {
    effectiveQuery = urlQuery;
  } else if (storedQuery) {
    effectiveQuery = storedQuery;
  }

  const currentFilters = useMemo(() => {
    const resolved = resolveDashboardFilters(effectiveQuery, savedFilters);
    return resolved.status === "ready" ? resolved.filters : EMPTY_FILTERS;
  }, [effectiveQuery, savedFilters]);

  const writeQuery = useCallback(
    (next: PendingQuery, sessionQuery: string) => {
      writeSession(storageKey, sessionQuery);
      setStored({ key: storageKey, query: sessionQuery });
      setPending(next);
      setUrlQuery(next.url, "replaceIn");
    },
    [setUrlQuery, storageKey],
  );

  const setCurrentFilters = useCallback(
    (next: FilterState) => {
      const update = dashboardFilterQueryForUpdate(next, savedFilters);
      if (update.omittedFromUrl) {
        console.warn(
          "Dashboard filters exceed the URL budget, so this link cannot carry them. They stay in this tab and Save still stores the full set.",
        );
      }
      writeQuery(
        { source: update.source, url: update.url },
        update.omittedFromUrl ? (update.source ?? "") : "",
      );
    },
    [savedFilters, writeQuery],
  );

  const clearUrlOverride = useCallback(() => {
    writeQuery({ source: null, url: null }, "");
  }, [writeQuery]);

  return { currentFilters, setCurrentFilters, clearUrlOverride };
}
