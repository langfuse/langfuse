import { eventsTableCols, type FilterState } from "@langfuse/shared";
import {
  omitFilterFacets,
  type FilterConfig,
} from "@/src/features/filters/lib/filter-config";
import { getEventsFilterName } from "@/src/features/events/config/eventsFilterNames";
import { renderFilterIcon } from "@/src/components/ItemBadge";
import { renderLevelIcon } from "@/src/components/ObservationLevelTag";

// Helper function to get column name from eventsTableCols by ID
export const getEventsColumnName = (id: string): string => {
  const column = eventsTableCols.find((col) => col.id === id);
  if (!column) {
    throw new Error(`Column ${id} not found in eventsTableCols`);
  }
  return column.name;
};

const isBooleanEqualityOperator = (operator: string): operator is "=" | "<>" =>
  operator === "=" || operator === "<>";

const migrateLegacyRootObservationFilters = (
  filters: FilterState,
): FilterState => {
  const hasRootObservationFilter = filters.some(
    (filter) =>
      filter.column === "isRootObservation" &&
      filter.type === "boolean" &&
      isBooleanEqualityOperator(filter.operator),
  );

  return filters.flatMap((filter) => {
    if (
      filter.column === "isRootObservation" &&
      filter.type === "boolean" &&
      isBooleanEqualityOperator(filter.operator)
    ) {
      return [
        {
          ...filter,
          operator: "=" as const,
          value: filter.operator === "<>" ? !filter.value : filter.value,
        },
      ];
    }

    if (
      (filter.column === "hasParentObservation" ||
        filter.column === "Has Parent Observation") &&
      filter.type === "boolean" &&
      isBooleanEqualityOperator(filter.operator)
    ) {
      if (hasRootObservationFilter) {
        return [];
      }

      return [
        {
          ...filter,
          column: "isRootObservation",
          operator: "=" as const,
          value: filter.operator === "=" ? !filter.value : filter.value,
        },
      ];
    }

    return [filter];
  });
};

export type ObservationEventsOmittableFilterColumn =
  | "sessionId"
  | "userId"
  | "promptName"
  | "topics";

export const observationEventsFilterConfig: FilterConfig = {
  tableName: "observations-events",

  columnDefinitions: eventsTableCols,

  defaultExpanded: ["environment", "name", "isRootObservation", "type"],

  migrateFilterState: migrateLegacyRootObservationFilters,

  // Observation-table facet order follows real sidebar usage (PostHog
  // `filters:applied`): the most-applied columns sit at the top.
  facets: [
    {
      type: "boolean" as const,
      column: "isRootObservation",
      label: getEventsFilterName("isRootObservation"),
      tooltip:
        "A root observation is top-level in a trace or marked as an app root by the SDK. Filter to 'True' to see root-level observations.",
    },
    {
      type: "categorical" as const,
      column: "name",
      label: getEventsFilterName("name"),
    },
    {
      type: "categorical" as const,
      column: "type",
      label: getEventsFilterName("type"),
      help: {
        description:
          "Observation types classify the work captured within a trace, such as generations, spans, tools, chains, and agents.",
        href: "https://langfuse.com/docs/observability/features/observation-types",
      },
      renderIcon: renderFilterIcon,
    },
    {
      type: "categorical" as const,
      column: "environment",
      label: getEventsFilterName("environment"),
    },
    {
      type: "categorical" as const,
      column: "traceName",
      label: getEventsFilterName("traceName"),
    },
    {
      type: "stringKeyValue" as const,
      column: "metadata",
      label: getEventsFilterName("metadata"),
    },
    {
      // Tags are a primary, user-defined filter — keep them near the identity
      // facets at the top of the sidebar rather than buried mid-list (LFE-10494).
      type: "categorical" as const,
      column: "traceTags",
      label: getEventsFilterName("traceTags"),
    },
    {
      type: "categorical" as const,
      column: "sessionId",
      label: getEventsFilterName("sessionId"),
    },
    {
      type: "categorical" as const,
      column: "userId",
      label: getEventsFilterName("userId"),
    },
    {
      type: "string" as const,
      column: "traceId",
      label: getEventsFilterName("traceId"),
    },
    {
      type: "categorical" as const,
      column: "level",
      label: getEventsFilterName("level"),
      renderIcon: renderLevelIcon,
    },
    {
      type: "categorical" as const,
      column: "providedModelName",
      label: getEventsFilterName("providedModelName"),
    },
    {
      type: "categorical" as const,
      column: "promptName",
      label: getEventsFilterName("promptName"),
    },
    {
      type: "numeric" as const,
      column: "latency",
      label: getEventsFilterName("latency"),
      min: 0,
      max: 60,
      unit: "s",
    },
    {
      type: "numericKeyValue" as const,
      column: "scores_avg",
      label: "Numeric Scores",
    },
    {
      type: "categorical" as const,
      column: "modelId",
      label: getEventsFilterName("modelId"),
    },
    {
      type: "categorical" as const,
      column: "version",
      label: getEventsFilterName("version"),
    },
    {
      type: "categorical" as const,
      column: "release",
      label: getEventsFilterName("release"),
    },
    {
      type: "string" as const,
      column: "statusMessage",
      label: getEventsFilterName("statusMessage"),
    },
    {
      type: "categorical" as const,
      column: "ingestionApiKey",
      label: getEventsFilterName("ingestionApiKey"),
    },
    {
      type: "categorical" as const,
      column: "ingestionSdkName",
      label: getEventsFilterName("ingestionSdkName"),
    },
    {
      type: "categorical" as const,
      column: "ingestionSdkVersion",
      label: getEventsFilterName("ingestionSdkVersion"),
    },
    {
      type: "categorical" as const,
      column: "ingestionSource",
      label: getEventsFilterName("ingestionSource"),
    },
    {
      type: "categorical" as const,
      column: "experimentDatasetId",
      label: getEventsFilterName("experimentDatasetId"),
    },
    {
      type: "categorical" as const,
      column: "experimentId",
      label: getEventsFilterName("experimentId"),
    },
    {
      type: "categorical" as const,
      column: "experimentName",
      label: getEventsFilterName("experimentName"),
    },
    {
      type: "numeric" as const,
      column: "timeToFirstToken",
      label: getEventsFilterName("timeToFirstToken"),
      min: 0,
      max: 60,
      unit: "s",
    },
    {
      type: "numeric" as const,
      column: "inputTokens",
      label: getEventsFilterName("inputTokens"),
      min: 0,
      max: 1000000,
    },
    {
      type: "numeric" as const,
      column: "cachedInputTokens",
      label: getEventsFilterName("cachedInputTokens"),
      min: 0,
      max: 1000000,
    },
    {
      type: "numeric" as const,
      column: "outputTokens",
      label: getEventsFilterName("outputTokens"),
      min: 0,
      max: 1000000,
    },
    {
      type: "numeric" as const,
      column: "totalTokens",
      label: getEventsFilterName("totalTokens"),
      min: 0,
      max: 1000000,
    },
    {
      type: "numeric" as const,
      column: "inputCost",
      label: getEventsFilterName("inputCost"),
      min: 0,
      max: 100,
      unit: "$",
    },
    {
      type: "numeric" as const,
      column: "cachedInputCost",
      label: getEventsFilterName("cachedInputCost"),
      min: 0,
      max: 100,
      unit: "$",
    },
    {
      type: "numeric" as const,
      column: "outputCost",
      label: getEventsFilterName("outputCost"),
      min: 0,
      max: 100,
      unit: "$",
    },
    {
      type: "numeric" as const,
      column: "totalCost",
      label: getEventsFilterName("totalCost"),
      min: 0,
      max: 100,
      unit: "$",
    },
    {
      type: "categorical" as const,
      column: "toolNames",
      label: getEventsFilterName("toolNames"),
    },
    {
      type: "categorical" as const,
      column: "calledToolNames",
      label: getEventsFilterName("calledToolNames"),
    },
    {
      type: "categorical" as const,
      column: "skillNamesAvailable",
      label: getEventsFilterName("skillNamesAvailable"),
    },
    {
      type: "categorical" as const,
      column: "skillsNamesLoaded",
      label: getEventsFilterName("skillsNamesLoaded"),
    },
    {
      type: "numeric" as const,
      column: "toolDefinitions",
      label: getEventsFilterName("toolDefinitions"),
      min: 0,
      max: 25,
    },
    {
      type: "numeric" as const,
      column: "toolCalls",
      label: getEventsFilterName("toolCalls"),
      min: 0,
      max: 25,
    },
    {
      type: "keyValue" as const,
      column: "score_categories",
      label: "Categorical Scores",
    },
    {
      type: "booleanKeyValue" as const,
      column: "score_booleans",
      label: "Boolean Scores",
    },
    {
      type: "numeric" as const,
      column: "commentCount",
      label: getEventsFilterName("commentCount"),
      min: 0,
      max: 100,
    },
    {
      type: "string" as const,
      column: "commentContent",
      label: getEventsFilterName("commentContent"),
    },
  ],
};

/** Added by the tracing table only when canViewTopics passes, so inheriting sidebars never show it. */
export const topicsFilterFacet = {
  type: "keyValue" as const,
  column: "topics",
  label: "Topics",
};

/**
 * The events table's sidebar config. Its metadata facet also offers numeric
 * comparisons: the events table compiles filters through the events
 * predicate source. `observationEventsFilterConfig` itself, which the
 * sessions and users sidebars reuse, keeps the text-only facet: the users
 * and sessions list servers build filters with `createFilterFromFilterState`,
 * which rejects `numberObject` on metadata.
 */
export function getObservationEventsFilterConfig(
  omittedFilter: ObservationEventsOmittableFilterColumn[] = [],
): FilterConfig {
  const config = omitFilterFacets(observationEventsFilterConfig, omittedFilter);
  return {
    ...config,
    facets: config.facets.map((facet) =>
      facet.type === "stringKeyValue" && facet.column === "metadata"
        ? { ...facet, numericValues: true }
        : facet,
    ),
  };
}
