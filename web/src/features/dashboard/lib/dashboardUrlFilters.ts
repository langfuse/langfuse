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
function decodeDashboardUrlFilters(query: string): FilterState | null {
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

export type DashboardFilterQueryUpdate = {
  /**
   * Full encoding of the view. `null` means it matches the saved filters.
   * `""` is an explicit clear. This is what the dashboard shows.
   */
  source: string | null;
  /**
   * Value for `?filter=`. `null` removes the param. This is never a truncated
   * subset of `source`: a view that does not fit is omitted from the link
   * entirely, and the caller keeps `source` for the live view.
   */
  url: string | null;
  omittedFromUrl: boolean;
};

/**
 * The next `filter` param, plus the full encoding when that param cannot
 * carry the view. Callers that only write `url` would drop filters from the
 * screen and then persist that shorter set on Save.
 */
export function dashboardFilterQueryForUpdate(
  next: FilterState,
  savedFilters: FilterState | undefined,
): DashboardFilterQueryUpdate {
  if (savedFilters !== undefined && filtersMatch(next, savedFilters)) {
    return { source: null, url: null, omittedFromUrl: false };
  }

  const encoded = encodeFiltersGeneric(next);
  if (encoded.length > MAX_URL_FILTER_QUERY_LENGTH) {
    return { source: encoded, url: null, omittedFromUrl: true };
  }
  return { source: encoded, url: encoded, omittedFromUrl: false };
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
