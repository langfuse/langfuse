import { useMemo, useState } from "react";
import { StringParam, useQueryParam } from "use-query-params";
import { encodeFiltersGeneric, type FilterState } from "@langfuse/shared";
import { z } from "zod";
import useSessionStorage from "@/src/components/useSessionStorage";
import { decodeAndNormalizeFilters } from "@/src/features/filters/hooks/useSidebarFilterState";
import {
  createTopicTraceRegistry,
  pruneStaleTopicFilters,
  type TopicFilterFacet,
} from "./topic-trace-filters";
import { resolveTopicFacetId } from "./topic-facet-selection";

const columns = [
  ...createTopicTraceRegistry(undefined, { traceFields: true }).columns,
];
const snapshotSchema = z.object({
  filter: z.string(),
  search: z.string().nullable(),
});
const snapshotsSchema = z.record(z.string(), snapshotSchema);
const emptySnapshot: FacetFilterSnapshot = { filter: "", search: null };
const emptySnapshots: Record<string, FacetFilterSnapshot> = {};

type TopicTraceFilterFacet = {
  facetId: string;
} & Partial<Pick<TopicFilterFacet, "name" | "topics" | "map">>;

/**
 * `mapId` scopes the filters to one map: topic IDs belong to the map that created them,
 * and filters stay active when switching facet tabs within the same map.
 * `undefined` means the shown map is not known yet; filters read empty and writes are ignored.
 */
export function useTopicTraceFilters(
  projectId: string,
  facets: readonly TopicTraceFilterFacet[],
  mapId: string | null | undefined,
  { facetsReady = false }: { facetsReady?: boolean } = {},
) {
  const [facetId, setFacetId] = useQueryParam("topicFacet", StringParam);
  const selectedFacetId = resolveTopicFacetId(facets, facetId ?? undefined);
  const [stored, setStored] = useSessionStorage<unknown>(
    "topics-trace-filters-v3",
    emptySnapshots,
  );
  const parsed = snapshotsSchema.safeParse(stored);
  const snapshots = parsed.success ? parsed.data : emptySnapshots;
  const storageKey = JSON.stringify(mapId ? [projectId, mapId] : [projectId]);
  const snapshot =
    mapId === undefined
      ? emptySnapshot
      : (snapshots[storageKey] ?? emptySnapshot);
  const rawFilters = useMemo(
    () => decodeAndNormalizeFilters(snapshot.filter, columns),
    [snapshot.filter],
  );
  const loadedFacets = useMemo<TopicFilterFacet[]>(
    () =>
      facetsReady
        ? facets.flatMap((facet) =>
            typeof facet.name === "string" && Array.isArray(facet.topics)
              ? [
                  {
                    facetId: facet.facetId,
                    name: facet.name,
                    topics: facet.topics,
                    map: facet.map ?? null,
                  },
                ]
              : [],
          )
        : [],
    [facetsReady, facets],
  );
  const facetsFingerprint = useMemo(
    () =>
      loadedFacets
        .map((facet) => {
          const ids = new Set([
            ...facet.topics.map((topic) => topic.id),
            ...(facet.map?.topics.map((topic) => topic.id) ?? []),
          ]);
          return `${facet.facetId ?? facet.name}:${[...ids].sort().join(",")}`;
        })
        .join("|"),
    [loadedFacets],
  );
  // Filters explicitly entered against the current facet set stay as typed (e.g. typos);
  // restored snapshots and filters whose topics disappeared after a refit are pruned.
  const [manualFilter, setManualFilter] = useState<{
    storageKey: string;
    filter: string;
    facetsFingerprint: string | null;
  } | null>(null);
  const matchesManualEntry =
    manualFilter !== null &&
    manualFilter.storageKey === storageKey &&
    manualFilter.filter === snapshot.filter;
  if (
    loadedFacets.length > 0 &&
    matchesManualEntry &&
    manualFilter.facetsFingerprint === null
  ) {
    setManualFilter({ ...manualFilter, facetsFingerprint });
  }
  const isManualForCurrentFacets =
    matchesManualEntry &&
    (manualFilter.facetsFingerprint === null ||
      manualFilter.facetsFingerprint === facetsFingerprint);
  const filters = useMemo(
    () =>
      loadedFacets.length > 0 && !isManualForCurrentFacets
        ? pruneStaleTopicFilters(rawFilters, loadedFacets)
        : rawFilters,
    [loadedFacets, isManualForCurrentFacets, rawFilters],
  );
  if (
    mapId !== undefined &&
    loadedFacets.length > 0 &&
    filters !== rawFilters
  ) {
    const prunedFilter = encodeFiltersGeneric(filters);
    if (snapshot.filter !== prunedFilter) {
      setStored((previous: unknown) => {
        const parsedPrevious = snapshotsSchema.safeParse(previous);
        const previousSnapshots = parsedPrevious.success
          ? parsedPrevious.data
          : emptySnapshots;
        const current = previousSnapshots[storageKey] ?? emptySnapshot;
        if (current.filter === prunedFilter) return previous;
        return {
          ...previousSnapshots,
          [storageKey]: { ...current, filter: prunedFilter },
        };
      });
    }
  }

  function updateSnapshot(patch: Partial<FacetFilterSnapshot>) {
    if (!selectedFacetId || mapId === undefined) return;
    setStored((previous: unknown) => {
      const parsedPrevious = snapshotsSchema.safeParse(previous);
      const snapshots = parsedPrevious.success
        ? parsedPrevious.data
        : emptySnapshots;
      const current = snapshots[storageKey] ?? emptySnapshot;
      const next = { ...current, ...patch };
      if (next.filter === current.filter && next.search === current.search)
        return previous;
      return { ...snapshots, [storageKey]: next };
    });
  }

  function setFilters(nextFilters: FilterState) {
    if (!selectedFacetId || mapId === undefined) return;
    const encoded = encodeFiltersGeneric(nextFilters);
    setManualFilter({
      storageKey,
      filter: encoded,
      facetsFingerprint: loadedFacets.length > 0 ? facetsFingerprint : null,
    });
    updateSnapshot({ filter: encoded });
  }

  function selectFacet(nextFacetId: string) {
    if (nextFacetId !== selectedFacetId) setFacetId(nextFacetId);
  }

  return {
    selectedFacetId,
    selectFacet,
    filters,
    setFilters,
    searchQuery: snapshot.search,
    setSearchQuery: (search: string | null) => updateSnapshot({ search }),
  };
}

type FacetFilterSnapshot = z.infer<typeof snapshotSchema>;
