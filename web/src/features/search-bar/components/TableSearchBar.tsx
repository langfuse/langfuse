import type { FilterState, TracingSearchType } from "@langfuse/shared";
import { EventsSearchBarRow } from "./EventsSearchBarRow";
import { useEventsSearchBar } from "../hooks/useEventsSearchBar";
import { DEFAULT_SEARCH_TYPE } from "../lib/commit";
import type { ComponentProps } from "react";
import type { FieldRegistry } from "../lib/fields";
import type { ObservedOptions } from "../lib/observed-options";
import type { ManagedEnvironmentPolicyConfig } from "@/src/features/filters/lib/managedEnvironmentPolicy";

const noSearchLane = () => {};

export function TableSearchBar({
  projectId,
  tableName,
  registry,
  valueWarnings,
  filterState,
  setFilterState,
  observed,
  managedEnvironmentPolicy,
  isV4,
  search,
  onRequestColumns,
  onRetryColumn,
  erroredColumns,
  locked,
  transformPaste,
  retryingColumns,
  inset = false,
  size = "default",
  spacing,
  searchIcon,
}: {
  projectId?: string;
  tableName: string;
  registry: FieldRegistry;
  valueWarnings?: ComponentProps<typeof EventsSearchBarRow>["valueWarnings"];
  filterState: FilterState;
  setFilterState: (filters: FilterState) => void;
  observed: ObservedOptions | undefined;
  managedEnvironmentPolicy?: ManagedEnvironmentPolicyConfig;
  isV4: boolean;
  search?: {
    query: string | null;
    type?: TracingSearchType[];
    setQuery: (query: string | null) => void;
    setType?: (type: TracingSearchType[]) => void;
  };
  onRequestColumns?: (columns: readonly string[]) => void;
  onRetryColumn?: (column: string) => void;
  erroredColumns?: ReadonlySet<string>;
  /** Filters the host applies itself, shown before the query. See `lockedQuery`. */
  locked?: ComponentProps<typeof EventsSearchBarRow>["locked"];
  /** Rewrites pasted text before it enters the bar, e.g. to keep secrets out of it. */
  transformPaste?: ComponentProps<typeof EventsSearchBarRow>["transformPaste"];
  retryingColumns?: ReadonlySet<string>;
  inset?: boolean;
  /** `large` on full-page lists; embedded toolbars keep the default. */
  size?: ComponentProps<typeof EventsSearchBarRow>["size"];
  /** `page` on full-page lists, matching Tracing's 12px inset. */
  spacing?: ComponentProps<typeof EventsSearchBarRow>["spacing"];
  /** searchIcon shows a search icon before the query */
  searchIcon?: boolean;
}) {
  // The host owns the applied query and scope; the bar edits both together.
  const { store, commit, applyFilters, hiddenFilters } = useEventsSearchBar({
    projectId,
    tableName,
    registry,
    enabled: true,
    isV4,
    filterState,
    setFilterState,
    observed,
    searchQuery: search?.query ?? null,
    setSearchQuery: search?.setQuery ?? noSearchLane,
    searchType: search?.type ?? DEFAULT_SEARCH_TYPE,
    analyticsSearchType: search?.setType ? undefined : (search?.type ?? []),
    setSearchType: search?.setType ?? noSearchLane,
  });

  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1">
        <EventsSearchBarRow
          spacing={inset ? "flush" : spacing}
          projectId={projectId}
          tableName={tableName}
          registry={registry}
          valueWarnings={valueWarnings}
          isV4={isV4}
          store={store}
          commit={commit}
          hiddenFilters={hiddenFilters}
          observed={observed}
          managedEnvironmentPolicy={managedEnvironmentPolicy}
          onApplyFilters={applyFilters}
          onRequestColumns={onRequestColumns}
          onRetryColumn={onRetryColumn}
          erroredColumns={erroredColumns}
          locked={locked}
          transformPaste={transformPaste}
          retryingColumns={retryingColumns}
          size={size}
          searchIcon={searchIcon}
        />
      </div>
    </div>
  );
}
