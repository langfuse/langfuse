import {
  TOPICS_MAX_FACETS_PER_MAP,
  type TopicFacet,
} from "@langfuse/shared/topics";

export function defaultTopicFacetIds(
  facets: readonly Pick<TopicFacet, "id" | "isBuiltIn">[],
) {
  const ids = new Set(facets.map((facet) => facet.id));
  return ids.size <= TOPICS_MAX_FACETS_PER_MAP
    ? [...ids]
    : facets.filter((facet) => facet.isBuiltIn).map((facet) => facet.id);
}

export function resolveTopicFacetId(
  facets: readonly { facetId: string }[],
  requestedId: string | undefined,
): string | undefined {
  if (facets.some((facet) => facet.facetId === requestedId)) return requestedId;
  return facets[0]?.facetId;
}
