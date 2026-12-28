import {
  type FilterState,
  decodeFiltersGeneric,
  encodeFiltersGeneric,
  MAX_URL_FILTER_QUERY_LENGTH,
} from "@langfuse/shared";

/**
 * Query param other Langfuse views use for a `FilterState`
 * (`encodeFiltersGeneric` / `decodeFiltersGeneric`).
 *
 * Absence means "use the dashboard's saved filters". An empty value means the
 * view was cleared, so a copied link stays cleared instead of restoring the
 * saved set.
 */
export const DASHBOARD_FILTER_QUERY_PARAM = "filter";

/**
 * Decodes a `filter` query value.
 * `[]` is an explicit empty view. `null` means the value was present but
 * contained no usable filter, so the caller keeps the saved filters.
 */
export function decodeDashboardUrlFilters(query: string): FilterState | null {
  if (query === "") return [];
  try {
    const filters = decodeFiltersGeneric(query);
    return filters.length > 0 ? filters : null;
  } catch {
    return null;
  }
}

/**
 * The filters the dashboard should show.
 * A usable URL value wins. Otherwise the saved filters, once they have loaded.
 */
export function resolveDashboardFilters(
  urlQuery: string | null | undefined,
  savedFilters: FilterState | undefined,
): { status: "pending" } | { status: "ready"; filters: FilterState } {
  if (typeof urlQuery === "string") {
    const decoded = decodeDashboardUrlFilters(urlQuery);
    if (decoded !== null) return { status: "ready", filters: decoded };
  }
  if (savedFilters === undefined) return { status: "pending" };
  return { status: "ready", filters: savedFilters };
}

function filtersMatch(left: FilterState, right: FilterState): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function encodeWithinBudget(filters: FilterState): {
  encoded: string;
  dropped: number;
} {
  let kept = filters;
  let encoded = encodeFiltersGeneric(kept);
  let dropped = 0;

  while (kept.length > 0 && encoded.length > MAX_URL_FILTER_QUERY_LENGTH) {
    let biggestIdx = 0;
    let biggestLen = -1;
    for (let i = 0; i < kept.length; i++) {
      const len = encodeFiltersGeneric([kept[i]]).length;
      if (len > biggestLen) {
        biggestLen = len;
        biggestIdx = i;
      }
    }
    kept = kept.filter((_, index) => index !== biggestIdx);
    dropped += 1;
    encoded = encodeFiltersGeneric(kept);
  }

  return { encoded, dropped };
}

/**
 * Value to write to `?filter=`. `null` removes the param so the page falls
 * back to the saved filters. Filters that would make the URL too long to load
 * are left out, largest first.
 */
export function dashboardFilterQueryForUpdate(
  next: FilterState,
  savedFilters: FilterState | undefined,
): { value: string | null; dropped: number } {
  if (savedFilters !== undefined && filtersMatch(next, savedFilters)) {
    return { value: null, dropped: 0 };
  }

  const { encoded, dropped } = encodeWithinBudget(next);
  if (
    savedFilters !== undefined &&
    filtersMatch(decodeDashboardUrlFilters(encoded) ?? [], savedFilters)
  ) {
    return { value: null, dropped };
  }
  return { value: encoded, dropped };
}

/** Path with one search param removed. Other params and the hash stay. */
export function withoutQueryParam(asPath: string, param: string): string {
  const hashIndex = asPath.indexOf("#");
  const hash = hashIndex === -1 ? "" : asPath.slice(hashIndex);
  const beforeHash = hashIndex === -1 ? asPath : asPath.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf("?");
  if (queryIndex === -1) return asPath;

  const path = beforeHash.slice(0, queryIndex);
  const params = new URLSearchParams(beforeHash.slice(queryIndex + 1));
  params.delete(param);
  const search = params.toString();
  return `${path}${search ? `?${search}` : ""}${hash}`;
}
