import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { useDebounce } from "@/src/hooks/useDebounce";

/** @internal */
export const WIDGET_FILTER_DEBOUNCE_MS = 600;

/**
 * Widgets keep the filters from before an edit until the input pauses, so
 * typing a value does not query every widget once per character. Filters that
 * change without an edit (saved filters, URL) reach the widgets at once.
 */
export function useWidgetFilters(
  currentFilters: FilterState,
  setCurrentFilters: (filters: FilterState) => void,
) {
  const [heldFilters, setHeldFilters] = useState<FilterState | null>(null);
  const releaseHeldFilters = useDebounce(
    () => setHeldFilters(null),
    WIDGET_FILTER_DEBOUNCE_MS,
    false,
  );

  return {
    widgetFilters: heldFilters ?? currentFilters,
    onFiltersEdit: (filters: FilterState) => {
      setHeldFilters((held) => held ?? currentFilters);
      releaseHeldFilters();
      setCurrentFilters(filters);
    },
  };
}
