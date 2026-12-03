import {
  toWidgetDefinition,
  getWidgetQueryView,
  type MultiQueryConfig,
  type WidgetDefinition,
} from "@langfuse/shared/dashboards";
import { partitionStoredUiTableFiltersToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";

export function toSavedWidgetEditorDefinition(
  widget: Parameters<typeof toWidgetDefinition>[0],
): WidgetDefinition {
  const definition = toWidgetDefinition(widget);
  if (definition.kind === "markdown") return definition;
  const normalizeSource = (source: MultiQueryConfig["queries"][number]) => {
    const { mappedFilters, unsupportedFilters } =
      partitionStoredUiTableFiltersToView(
        getWidgetQueryView(source.view),
        source.filters,
      );
    return {
      ...source,
      filters: [...mappedFilters, ...unsupportedFilters],
    };
  };
  return {
    ...definition,
    config: {
      ...definition.config,
      queries: definition.config.queries.map(normalizeSource),
    },
  };
}
