import { useEffect } from "react";
import { useStore } from "zustand";
import { type z } from "zod";
import { type FilterState } from "@langfuse/shared";
import { type ViewVersion, type views } from "@langfuse/shared/query";
import { Button } from "@/src/components/design-system/Button/Button";
import { SearchComposer } from "@/src/features/search-bar/components/SearchComposer/SearchComposer";
import { useEventsSearchBar } from "@/src/features/search-bar/hooks/useEventsSearchBar";
import { SearchBarStoreProvider } from "@/src/features/search-bar/store/SearchBarStoreProvider";
import {
  draftsSemanticallyEqual,
  type SearchBarStore,
} from "@/src/features/search-bar/store/searchBarStore";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";
import { parse } from "@/src/features/search-bar/lib/langQ";
import { type ASTNode } from "@/src/features/search-bar/lib/ast";
import { type FieldRegistry } from "@/src/features/search-bar/lib/fields";
import { useMetricsFilterBuilderData } from "@/src/features/metrics/components/ConnectedMetricsFilterBuilder";
import {
  mapViewFilterToUiTableFilter,
  partitionWidgetUiTableFiltersToView,
} from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import {
  widgetFilterObservedOptions,
  widgetFilterRegistry,
} from "./widgetFilterRegistry";

const noSearch = () => {};

export function MultiQueryFilterBar({
  view,
  version,
  projectId,
  dateRange,
  filters,
  onChange,
  onHasInvalidFiltersChange,
}: {
  view: z.infer<typeof views>;
  version: ViewVersion;
  projectId: string;
  dateRange?: { from: Date; to?: Date };
  filters: FilterState;
  onChange: (filters: FilterState) => void;
  onHasInvalidFiltersChange: (invalid: boolean) => void;
}) {
  const data = useMetricsFilterBuilderData({
    view,
    version,
    projectId,
    dateRange,
    filters,
  });
  const registry = widgetFilterRegistry(data.columns, view, version);
  const observed = widgetFilterObservedOptions(
    data.columns,
    data.stringObjectValueOptions,
    data.observedFilterOptions,
    view,
  );
  const editorFilters = mapViewFilterToUiTableFilter(view, filters);
  const projection = filterStateToQueryText(editorFilters, {}, registry);
  const apply = (next: FilterState) => {
    const { mappedFilters, unsupportedFilters } =
      partitionWidgetUiTableFiltersToView(view, next);
    onChange([...mappedFilters, ...unsupportedFilters]);
  };
  const { store, commit } = useEventsSearchBar({
    tableName: "dashboardWidget",
    enabled: true,
    isV4: version === "v2",
    filterState: editorFilters,
    setFilterState: apply,
    observed,
    searchQuery: null,
    searchType: [],
    setSearchQuery: noSearch,
    setSearchType: noSearch,
    registry,
  });

  const onMetadataKeyChange = data.onStringObjectKeyChange;

  // The external editor store owns its unfinished text. Applied widget filters
  // change only through a successful commit, so the chart keeps its last scope.
  useEffect(() => {
    const reportDraft = () => {
      const state = store.getState();
      onHasInvalidFiltersChange(
        !state.draftValid ||
          !draftsSemanticallyEqual(
            state.draft,
            projection.text,
            undefined,
            registry,
          ),
      );
      if (onMetadataKeyChange) {
        for (const key of metadataKeys(
          parse(state.draft, registry).ast,
          registry,
        )) {
          onMetadataKeyChange(key);
        }
      }
    };
    reportDraft();
    return store.subscribe(reportDraft);
  }, [
    store,
    projection.text,
    registry,
    onHasInvalidFiltersChange,
    onMetadataKeyChange,
  ]);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <SearchBarStoreProvider
        store={store}
        commit={(trigger, options) =>
          store.getState().draftValid ? commit(trigger, options) : null
        }
      >
        <SearchComposer registry={registry} observed={observed} />
      </SearchBarStoreProvider>
      <FilterDraftStatus
        store={store}
        committedText={projection.text}
        registry={registry}
      />
      {projection.skippedFilters.map((filter, index) => (
        <div
          key={index}
          className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs"
        >
          <span className="min-w-0 flex-1 break-words">
            Retained filter: {filter.column}
            {"key" in filter ? `.${filter.key}` : ""} {filter.operator}{" "}
            {"value" in filter ? JSON.stringify(filter.value) : ""}. Switch to a
            compatible data source to edit it.
          </span>
          <Button
            variant="text"
            size="sm"
            text="Remove"
            onClick={() =>
              apply(editorFilters.filter((item) => item !== filter))
            }
          />
        </div>
      ))}
    </div>
  );
}

function FilterDraftStatus({
  store,
  committedText,
  registry,
}: {
  store: SearchBarStore;
  committedText: string;
  registry: FieldRegistry;
}) {
  const draft = useStore(store, (state) => state.draft);
  const valid = useStore(store, (state) => state.draftValid);
  const dirty =
    !valid ||
    !draftsSemanticallyEqual(draft, committedText, undefined, registry);
  return (
    <div
      role="status"
      hidden={!dirty}
      className={
        dirty
          ? "text-muted-foreground flex items-center gap-2 text-xs"
          : "hidden"
      }
    >
      <span className="flex-1">
        {valid
          ? "Press Enter to apply."
          : "Finish this condition or choose a suggestion."}{" "}
        Preview uses applied filters.
      </span>
      <Button
        variant="text"
        size="sm"
        text="Discard"
        onClick={() => store.getState().actions.setDraft(committedText)}
      />
    </div>
  );
}

function metadataKeys(node: ASTNode | null, registry: FieldRegistry): string[] {
  if (!node) return [];
  if (node.kind === "and" || node.kind === "or")
    return node.children.flatMap((child) => metadataKeys(child, registry));
  if (node.kind === "not") return metadataKeys(node.child, registry);
  if (node.kind !== "filter") return [];
  const field = registry.resolveField(node.key);
  return field?.type === "metadata" && field.key ? [field.key] : [];
}
