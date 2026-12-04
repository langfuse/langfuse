import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { MultiQueryFilterBar } from "@/src/features/dashboard-blocks/multi-query/MultiQueryFilterBar";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { VIEW_FILTER_REGISTRY } from "@/src/features/views/data/filterRegistry";
import { viewResourceFilterRegistry } from "@/src/features/views/data/resourceFilterRegistry";
import { type ResourceId } from "@/src/features/views/data/resources";
import { resolveFilters } from "@/src/features/views/data/requests";
import {
  VIEW_LIMITS,
  type FilterTemplate,
} from "@/src/features/views/definition/schema";

/** Native filters retain parameter tokens until the request executes. */
export function ViewRequestFilters({
  projectId,
  view,
  resource,
  filters,
  onChange,
  onInvalidChange,
}: {
  projectId: string;
  view?: "observations" | "traces";
  resource?: ResourceId;
  filters: FilterTemplate[];
  onChange: (filters: FilterTemplate[]) => void;
  onInvalidChange: (invalid: boolean) => void;
}) {
  const [limitError, setLimitError] = useState<string | null>(null);
  const nativeFilters = resolveFilters(filters);
  const applyFilters = (next: FilterState) => {
    if (next.length > VIEW_LIMITS.maxFilters) {
      setLimitError(`Use no more than ${VIEW_LIMITS.maxFilters} filters.`);
      onInvalidChange(true);
      return;
    }
    setLimitError(null);
    onChange(next);
  };
  const reportInvalid = (invalid: boolean) =>
    onInvalidChange(invalid || limitError !== null);
  const registry = resource
    ? viewResourceFilterRegistry(resource)
    : VIEW_FILTER_REGISTRY;
  const editor = (() => {
    if (view)
      return (
        <MultiQueryFilterBar
          projectId={projectId}
          view={view}
          version="v2"
          filters={nativeFilters}
          onChange={applyFilters}
          onHasInvalidFiltersChange={reportInvalid}
        />
      );
    if (registry)
      return (
        <TableSearchBar
          projectId={projectId}
          tableName="view-request-filters"
          registry={registry}
          filterState={nativeFilters}
          setFilterState={applyFilters}
          observed={undefined}
          isV4
          inset
          onHasInvalidFiltersChange={reportInvalid}
        />
      );
    return (
      <p className="text-muted-foreground text-sm">
        This API does not support request filters.
      </p>
    );
  })();

  return (
    <div className="ph-no-capture flex min-w-0 flex-col gap-2">
      {editor}
      <FormError message={limitError} />
      <p className="text-muted-foreground text-xs">
        Values can reference a page parameter, for example {"{{agent}}"}.
      </p>
    </div>
  );
}
