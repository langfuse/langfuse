import { useMemo } from "react";
import type { FilterState } from "@langfuse/shared";
import { type ObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { cn } from "@/src/utils/tailwind";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { orderedFacetTopics } from "./facet-topics";
import {
  createTopicTraceRegistry,
  TOPIC_ASSIGNMENT_OPTIONS,
  type TopicFilterFacet,
  unavailableTopicValues,
} from "./topic-trace-filters";

export function TopicsTraceToolbar({
  projectId,
  facetName,
  activeFacetId,
  topics,
  allFacets,
  checkTopicValues = true,
  filters,
  onFiltersChange,
  searchQuery,
  onSearchQueryChange,
  traceFields,
  divider = true,
}: TopicsTraceToolbarProps) {
  const hasTraceFields = Boolean(traceFields);
  const warnings = useMemo(
    () =>
      checkTopicValues && allFacets
        ? unavailableTopicValues(filters, allFacets)
        : undefined,
    [checkTopicValues, filters, allFacets],
  );
  const registry = useMemo(
    () =>
      createTopicTraceRegistry(facetName, {
        traceFields: hasTraceFields,
        topics,
        allFacets,
      }),
    [facetName, hasTraceFields, topics, allFacets],
  );
  const observedTopics = useMemo<ObservedOptions>(() => {
    const isActiveFacet = (facet: { facetId?: string; name: string }) => {
      if (activeFacetId) return facet.facetId === activeFacetId;
      return facet.name === facetName;
    };
    const facetsForOptions: readonly {
      name: string;
      topics: readonly { id: string; name: string }[];
    }[] =
      allFacets && allFacets.length > 0
        ? [
            // Sibling facets first so cross-facet suggestions surface immediately in the picker.
            ...allFacets
              .filter((facet) => !isActiveFacet(facet))
              .map((facet) => ({
                name: facet.name,
                topics: orderedFacetTopics({
                  topics: facet.topics,
                  map: facet.map ?? null,
                }),
              })),
            { name: facetName, topics },
          ]
        : [{ name: facetName, topics }];

    const entries: ObservedOptions = {
      topics: facetsForOptions.map((facet) => ({
        value: facet.name,
        type:
          facetsForOptions.length > 1
            ? topicCountLabel(facet.topics.length)
            : undefined,
      })),
    };
    for (const facet of facetsForOptions) {
      entries[`topics.${facet.name}`] = facet.topics.map((topic) => ({
        value: topic.id,
      }));
    }
    return entries;
  }, [allFacets, activeFacetId, facetName, topics]);

  return (
    <div className={cn("shrink-0", divider ? "border-b p-2" : "px-4 pt-3")}>
      <TableSearchBar
        projectId={projectId}
        tableName="topics"
        registry={registry}
        valueWarnings={warnings}
        filterState={filters}
        setFilterState={onFiltersChange}
        observed={{
          ...traceFields?.observed,
          ...observedTopics,
          assignment: TOPIC_ASSIGNMENT_OPTIONS.map((option) => ({
            value: option.displayValue,
          })),
        }}
        onRequestColumns={traceFields?.onRequestColumns}
        onRetryColumn={traceFields?.onRetryColumn}
        erroredColumns={traceFields?.erroredColumns}
        retryingColumns={traceFields?.retryingColumns}
        isV4
        inset
        search={{
          query: searchQuery,
          type: ["id"],
          setQuery: onSearchQueryChange,
        }}
      />
    </div>
  );
}

/** Value suggestions for the trace fields; stories may leave `observed` empty. */
type TopicTraceFieldSuggestions = {
  observed: ObservedOptions | undefined;
  onRequestColumns?: (columns: readonly string[]) => void;
  onRetryColumn?: (column: string) => void;
  erroredColumns?: ReadonlySet<string>;
  retryingColumns?: ReadonlySet<string>;
};

type TopicsTraceToolbarProps = {
  projectId?: string;
  facetName: string;
  activeFacetId?: string;
  topics: readonly { id: string; name: string }[];
  /** All facets in the current map; enables cross-facet `topics.<Facet>` autocomplete and options. */
  allFacets?: readonly TopicFilterFacet[];
  checkTopicValues?: boolean;
  filters: FilterState;
  onFiltersChange: (filters: FilterState) => void;
  searchQuery: string | null;
  onSearchQueryChange: (query: string | null) => void;
  /** Offers trace fields (session, user, tags, …) next to topic and assignment. */
  traceFields?: TopicTraceFieldSuggestions;
  /** Off when something below already draws the line, e.g. a table header. */
  divider?: boolean;
};

function topicCountLabel(count: number) {
  return `${count} ${count === 1 ? "topic" : "topics"}`;
}
