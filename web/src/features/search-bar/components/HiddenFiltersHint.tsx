import type { FilterState } from "@langfuse/shared";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FilterSummary } from "@/src/features/filters/components/FilterSummary";

/**
 * Applied filters with no search-bar grammar form (they stay sidebar-only):
 * a count beside the bar, listed on hover, so the bar never hides a filter
 * silently.
 */
export function HiddenFiltersHint({ filters }: { filters: FilterState }) {
  const label = `+${filters.length} hidden ${filters.length === 1 ? "filter" : "filters"}`;
  return (
    <CustomTooltip
      content={
        <div className="flex flex-col gap-1.5 text-xs">
          <p>Applied, but not shown in the search bar:</p>
          <div className="flex flex-wrap gap-1">
            <FilterSummary filterState={filters} />
          </div>
          <p className="text-muted-foreground">
            Edit them in the filter sidebar or builder.
          </p>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <Badge
          {...getTriggerProps()}
          tabIndex={0}
          text={label}
          color="filled"
          size="md"
          interactive
        />
      )}
    </CustomTooltip>
  );
}
