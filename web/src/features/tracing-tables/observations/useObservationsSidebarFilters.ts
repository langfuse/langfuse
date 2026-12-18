import { getGenerationLikeTypes, type FilterState } from "@langfuse/shared";
import {
  useSidebarFilterState,
  type FacetOptions,
  type UseSidebarFilterStateOptions,
} from "@/src/features/filters/hooks/useSidebarFilterState";
import type { FilterConfig } from "@/src/features/filters/lib/filter-config";

export type ObservationFilterScope = {
  promptName?: string;
  promptVersion?: number;
  hasSavedView: boolean;
};

const PROMPT_TYPE_FILTER: FilterState = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: [...getGenerationLikeTypes(), "SPAN"],
  },
];

export function useObservationsSidebarFilters(
  config: FilterConfig,
  options: FacetOptions,
  hookOptions: UseSidebarFilterStateOptions,
  { promptName, promptVersion, hasSavedView }: ObservationFilterScope,
) {
  const usePromptDefault = !hasSavedView && (promptName || promptVersion);
  return useSidebarFilterState(config, options, {
    ...hookOptions,
    defaultExplicitFilterState: usePromptDefault
      ? PROMPT_TYPE_FILTER
      : undefined,
  });
}
