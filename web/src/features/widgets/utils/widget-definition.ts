import {
  toWidgetDefinition,
  flattenMultiQueryTab,
  getWidgetQueryView,
  type MultiQueryTab,
  type WidgetDefinition,
} from "@langfuse/shared/dashboards";
import { partitionStoredUiTableFiltersToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";

export function toSavedWidgetEditorDefinition(
  widget: Parameters<typeof toWidgetDefinition>[0],
): WidgetDefinition {
  const stored = toWidgetDefinition(widget);
  const definition =
    stored.kind === "multiQuery" &&
    stored.version === 1 &&
    stored.config.tabs.length === 1
      ? {
          version: 2 as const,
          kind: "multiQuery" as const,
          config: flattenMultiQueryTab(stored.config, stored.config.tabs[0]!),
        }
      : stored;
  if (definition.kind === "markdown") return definition;
  const normalizeSource = (source: MultiQueryTab["queries"][number]) => {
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
  if (definition.version === 1)
    return {
      ...definition,
      config: {
        ...definition.config,
        tabs: definition.config.tabs.map((tab) => ({
          ...tab,
          queries: tab.queries.map(normalizeSource),
        })),
      },
    };
  return {
    ...definition,
    config: {
      ...definition.config,
      queries: definition.config.queries.map(normalizeSource),
    },
  };
}
