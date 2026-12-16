import { useMemo, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/router";
import { keepPreviousData } from "@tanstack/react-query";
import { type FilterState } from "@langfuse/shared";
import { type CrossFacetTopicFilter } from "@langfuse/shared/topics";
import { useMediaQuery } from "react-responsive";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  useDefaultLayout,
} from "@/src/components/ui/resizable";
import { cn } from "@/src/utils/tailwind";
import { api } from "@/src/utils/api";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import { TopicsEmptyState } from "../TopicsEmptyState";
import {
  type Facet,
  orderedFacetTopics,
  type TopicTraceQuery,
  type UseTopicTraces,
} from "../facet-topics";
import {
  prepareTopicDisplay,
  type TopicDisplay,
  UNASSIGNED_TOPIC_ID,
} from "../prepare-topic-display";
import { TopicTraceList } from "../TopicTraceList";
import { TopicsSplit } from "../TopicsSplit";
import { labelColorsFromGroups } from "../topic-status-badges";
import {
  scatterSwatchColor,
  UNASSIGNED_SWATCH_COLOR,
} from "../topic-map-colors";
import {
  filterTopicTraces,
  partitionTopicTraceFilters,
  pickedTopicFilters,
  pickedTopicId,
  topicsFilters,
  topicTraceQuery,
  topicTracingFilters,
} from "../topic-trace-filters";
import { type TopicMapScope } from "../useFacetTopicTraces";
import { type TopicTraceFilters } from "../useTopicTraceFilters";
import { useTopicResultsTraceSuggestions } from "../useTopicTraceFilter";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { useTopicsCapture } from "../useTopicsCapture";
import { compareTopicMatches, type TopicMatch } from "./prepare-topic-map";
import { ScatterMap } from "./ScatterMap";
import { TopicGroupScatter } from "./TopicGroupScatter";
import { topicValue } from "../topic-value-display";
import {
  prepareTopicGroups,
  topicGroup,
  type TopicGroupControls,
} from "../topic-groups";

/** The scatter above one-line topic rows, with the selected topic's traces beside them. */
export function ScatterTopicsView({
  projectId,
  scope,
  facet,
  allFacets,
  mapResult,
  traceFilters,
  showUnassigned,
  peekView,
  tracePanelRef,
  useTraces,
  onOpenTrace,
  groupControls,
}: ScatterTopicsViewProps) {
  // A dot click opens its trace in the peek; the map keeps that dot's card open while the peek shows it.
  const router = useRouter();
  const capture = useTopicsCapture();
  const peekTraceId =
    typeof router.query.peek === "string" ? router.query.peek : null;
  // The rows are the map's legend, so they take the scatter's colors.
  // Stable groups keep the grouped map's model, so re-renders don't rebuild the scene.
  const grouped = groupControls !== undefined;
  const { flatTopics, total, groups } = useMemo(() => {
    const display = prepareTopicDisplay(facet, "treemap");
    return {
      flatTopics: display.topics,
      total: display.total,
      groups: grouped ? prepareTopicGroups(facet, display.topics) : [],
    };
  }, [facet, grouped]);
  const unassignedTopic = flatTopics.find(
    (topic) => topic.id === UNASSIGNED_TOPIC_ID,
  );
  // Grouped, the rows list the visible groups' topics in their group's color.
  const visibleGroups = groups.filter((group) =>
    groupControls?.openGroupId
      ? group.id === groupControls.openGroupId
      : groupControls?.shownGroupIds.has(group.id),
  );
  const topics =
    groups.length > 0
      ? [
          ...visibleGroups
            .flatMap((group) => group.topics)
            .toSorted((a, b) => b.count - a.count),
          ...(unassignedTopic &&
          !groupControls?.openGroupId &&
          groupControls?.showUnassigned
            ? [unassignedTopic]
            : []),
        ]
      : withScatterColors(flatTopics);
  const groupedTopics = groups.flatMap((group) => group.topics);
  // A stable list keeps the highlight set, and so a pinned card, across selection re-renders.
  const searchTopics = useMemo(() => orderedFacetTopics(facet), [facet]);
  const facetsInMap = useMemo(
    () => (allFacets && allFacets.length > 0 ? allFacets : [facet]),
    [allFacets, facet],
  );
  const traceFieldSuggestions = useTopicResultsTraceSuggestions(projectId);
  // Active-facet filters highlight client-side; cross-facet and trace-field filters resolve on the server.
  const {
    activeFacetFilters,
    otherFacetFilters,
    otherFacetTopics,
    traceFieldFilters,
  } = useMemo(
    () => partitionTopicTraceFilters(traceFilters.filters, facet, facetsInMap),
    [traceFilters.filters, facet, facetsInMap],
  );
  const hasTraceFieldFilters = traceFieldFilters.length > 0;
  const hasOtherFacetFilters = otherFacetFilters.length > 0;
  // The search bar holds the selection: picking a topic writes its filter there.
  const searchFacet = {
    facetId: facet.facetId,
    name: facet.name,
    topics: searchTopics,
  };
  const selectedTopicId = pickedTopicId(
    activeFacetFilters,
    searchFacet,
    traceFilters.searchQuery,
  );
  // Collapsed, Unassigned has no row but can still be picked from the rail.
  const selected = [
    ...topics,
    ...groupedTopics,
    ...(unassignedTopic ? [unassignedTopic] : []),
  ].find((topic) => topic.id === selectedTopicId);
  const selectedGroup = topicGroup(groups, selected?.id);
  // With a group open and nothing picked or typed, the list holds that group's traces.
  const listedGroup =
    selected ||
    activeFacetFilters.length > 0 ||
    traceFilters.searchQuery?.trim()
      ? undefined
      : visibleGroups.find((group) => group.id === groupControls?.openGroupId);
  const listedGroupTopicIds = listedGroup?.topics.map((topic) => topic.id);
  const isSearching =
    !selected &&
    !listedGroup &&
    (traceFilters.filters.length > 0 ||
      Boolean(traceFilters.searchQuery?.trim()));
  const traces = useTraces(listQuery());
  function listQuery(): TopicTraceQuery | null {
    if (otherFacetTopics === null) return null;
    if (isSearching)
      return topicTraceQuery(
        traceFilters.filters,
        traceFilters.searchQuery,
        searchFacet,
        {
          assignedOnly: !showUnassigned,
          allFacets: facetsInMap,
        },
      );
    if (selected || listedGroupTopicIds)
      return {
        ...(selected
          ? topicQuery(selected.id)
          : {
              topicIds: {
                operator: "any of" as const,
                values: listedGroupTopicIds ?? [],
              },
            }),
        ...(hasTraceFieldFilters && { filter: traceFieldFilters }),
        ...(otherFacetTopics.length > 0 && { otherFacetTopics }),
      };
    return {
      ...(showUnassigned ? {} : { assigned: true }),
      ...(hasTraceFieldFilters && { filter: traceFieldFilters }),
      ...(otherFacetTopics.length > 0 && { otherFacetTopics }),
    };
  }
  // Picking a topic replaces the search and active-facet filters with its filter;
  // picking it again, or null, clears it. Cross-facet and trace field filters stay.
  function selectTopic(topicId: string | null, surface: "row" | "map") {
    if (topicId !== null && topicId !== selectedTopicId)
      capture("topics:topic_selected", {
        view: "scatter",
        surface,
        isUnassigned: topicId === UNASSIGNED_TOPIC_ID,
      });
    const nextTopicFilters =
      topicId === null || topicId === selectedTopicId
        ? []
        : pickedTopicFilters(
            facet.name,
            topicId === UNASSIGNED_TOPIC_ID ? null : topicId,
          );
    traceFilters.setSearchQuery(null);
    traceFilters.setFilters([
      ...nextTopicFilters,
      ...otherFacetFilters,
      ...traceFieldFilters,
    ]);
  }
  function openMapTrace(traceId: string | null) {
    if (!traceId) return clearPickedTopic();
    if (document.fullscreenElement)
      document.exitFullscreen().catch(() => undefined);
    onOpenTrace(traceId);
  }
  // Map resets (Fit, Escape, an empty click) drop a picked topic but keep a typed search.
  function clearPickedTopic() {
    if (selected) selectTopic(null, "map");
  }
  function listTitle() {
    if (isSearching) return "Matching traces";
    return selected?.name ?? listedGroup?.name ?? "All traces";
  }
  function listCount() {
    // A search or server-side filter's total is unknown; the list only holds the loaded pages.
    if (isSearching || hasTraceFieldFilters || hasOtherFacetFilters)
      return null;
    return selected?.count ?? listedGroup?.count ?? facet.counts.total;
  }
  // Bars scale to the biggest real topic; Unassigned would flatten the rest.
  const maxCount = Math.max(
    1,
    ...topics
      .filter((topic) => topic.id !== UNASSIGNED_TOPIC_ID)
      .map((topic) => topic.count),
  );
  const isWide = useMediaQuery({ query: "(min-width: 1024px)" });
  const mapTopics = useScatterMapTopics(facet);
  const mapData = mapResult.data;
  const activeSearchKey = JSON.stringify([
    activeFacetFilters,
    traceFilters.searchQuery,
  ]);
  const hasActiveFacetFilter =
    activeFacetFilters.length > 0 || Boolean(traceFilters.searchQuery?.trim());
  const topicHighlightIds = useMemo(() => {
    if (mapData?.status !== "ready" || !hasActiveFacetFilter) return undefined;
    if (selectedTopicId !== null && !traceFilters.searchQuery?.trim()) {
      const topicId =
        selectedTopicId === UNASSIGNED_TOPIC_ID ? null : selectedTopicId;
      return new Set(
        mapData.points
          .filter((point) => (point.topicId ?? null) === topicId)
          .map((point) => point.traceId),
      );
    }
    const names = new Map(searchTopics.map((topic) => [topic.id, topic.name]));
    const [filters, searchQuery] = JSON.parse(activeSearchKey) as [
      FilterState,
      string | null,
    ];
    return new Set(
      filterTopicTraces(
        mapData.points.map((point) => ({
          ...point,
          topicName: point.topicId ? (names.get(point.topicId) ?? null) : null,
        })),
        filters,
        searchQuery,
        { facetId: facet.facetId, name: facet.name, topics: searchTopics },
      ).map((point) => point.traceId),
    );
  }, [
    mapData,
    hasActiveFacetFilter,
    selectedTopicId,
    traceFilters.searchQuery,
    activeSearchKey,
    searchTopics,
    facet.facetId,
    facet.name,
  ]);
  const { ids: serverMatches, error: serverMatchesError } = useMapMatches(
    projectId,
    facet.map?.runId,
    scope,
    traceFieldFilters,
    otherFacetTopics,
  );
  // A failed match is unknown, not zero, so rows and labels keep their plain counts.
  const topicMatches = useMemo(
    () =>
      serverMatches && !serverMatchesError && mapData?.status === "ready"
        ? countTopicMatches(mapData.points, serverMatches)
        : null,
    [serverMatches, serverMatchesError, mapData],
  );
  const labelMatchCounts = useMemo(
    () =>
      topicMatches &&
      new Map(
        [...topicMatches].map(([topicId, count]) => [topicId, count.matched]),
      ),
    [topicMatches],
  );
  const listMatch = (() => {
    if (!topicMatches) return null;
    if (selected)
      return topicMatches.get(selected.id) ?? { matched: 0, mapped: 0 };
    // A search or active-facet filter narrows the list beyond what the map counts.
    if (hasActiveFacetFilter) return null;
    const listed = listedGroupTopicIds && new Set(listedGroupTopicIds);
    let matched = 0;
    let mapped = 0;
    for (const [topicId, count] of topicMatches) {
      if (!showUnassigned && topicId === UNASSIGNED_TOPIC_ID) continue;
      if (listed && !listed.has(topicId)) continue;
      matched += count.matched;
      mapped += count.mapped;
    }
    return { matched, mapped };
  })();
  // Active-facet filters and server-side filters (cross-facet + trace fields) both have to match.
  const highlightedTraceIds = useMemo(() => {
    if (!serverMatches || mapData?.status !== "ready") return topicHighlightIds;
    if (!topicHighlightIds) return serverMatches;
    return new Set(
      [...topicHighlightIds].filter((id) => serverMatches.has(id)),
    );
  }, [topicHighlightIds, serverMatches, mapData?.status]);
  const listedGroupKey =
    listedGroupTopicIds && JSON.stringify(listedGroupTopicIds);
  const resolvedTracingFilters = useMemo(
    () =>
      topicTracingFilters(
        listedGroupKey
          ? [
              ...topicsFilters(
                facet.name,
                JSON.parse(listedGroupKey) as string[],
              ),
              ...traceFilters.filters,
            ]
          : traceFilters.filters,
        traceFilters.searchQuery,
        facet,
        facetsInMap,
        { assignedOnly: !showUnassigned },
      ),
    [
      listedGroupKey,
      traceFilters.filters,
      traceFilters.searchQuery,
      facet,
      facetsInMap,
      showUnassigned,
    ],
  );
  // The map shows a selection only while it still matches, like the list.
  const mapSelectedTraceId =
    peekTraceId &&
    (!highlightedTraceIds || highlightedTraceIds.has(peekTraceId))
      ? peekTraceId
      : null;
  if (facet.topics.length === 0) {
    return <TopicsEmptyState />;
  }
  const rows = (
    <ul
      aria-label="Topics"
      className="scroll-fade-y flex min-h-0 flex-1 flex-col gap-px overflow-y-auto p-2"
    >
      {(topicMatches ? byMatchRatio(topics, topicMatches) : topics).map(
        (topic) => (
          <li key={topic.id}>
            <TopicRow
              topic={topic}
              maxCount={maxCount}
              value={topicValue(topic.count, total)}
              match={
                topicMatches
                  ? (topicMatches.get(topic.id) ?? { matched: 0, mapped: 0 })
                  : undefined
              }
              selected={topic.id === selected?.id}
              onSelect={() => selectTopic(topic.id, "row")}
            />
          </li>
        ),
      )}
    </ul>
  );
  return (
    <TopicsSplit
      id="topics-scatter-new-split"
      orientation={isWide ? "horizontal" : "vertical"}
      defaultTopicsSize="50%"
      topics={
        facet.map ? (
          <MapAndRowsSplit
            map={
              <>
                {serverMatchesError && (
                  <div className="p-2">
                    <Banner variant="error">
                      <p className="break-words">
                        Matching dots could not load:{" "}
                        {serverMatchesError.message}
                      </p>
                    </Banner>
                  </div>
                )}
                <div className="flex min-h-0 flex-1 flex-col">
                  {groupControls && groups.length > 0 ? (
                    <TopicGroupScatter
                      mapKey={facet.map.runId}
                      total={total}
                      groups={groups}
                      unassigned={unassignedTopic}
                      controls={groupControls}
                      query={mapResult}
                      pickedTopic={
                        selectedTopicId === UNASSIGNED_TOPIC_ID
                          ? null
                          : selectedTopicId
                      }
                      matchingTraceIds={highlightedTraceIds}
                      matchCounts={labelMatchCounts ?? undefined}
                      onSelectTopic={(topicId) =>
                        topicId === null
                          ? clearPickedTopic()
                          : selectTopic(topicId, "map")
                      }
                      onSelectTrace={openMapTrace}
                      selectedTraceId={mapSelectedTraceId}
                      pinSelection
                    />
                  ) : (
                    <ScatterMap
                      key={facet.map.runId}
                      query={mapResult}
                      topics={mapTopics}
                      selectedTopic={null}
                      pickedTopic={
                        selectedTopicId === UNASSIGNED_TOPIC_ID
                          ? null
                          : selectedTopicId
                      }
                      matchingTraceIds={highlightedTraceIds}
                      matchCounts={labelMatchCounts ?? undefined}
                      onSelectTopic={(topicId) =>
                        topicId === null
                          ? clearPickedTopic()
                          : selectTopic(topicId, "map")
                      }
                      onSelectTrace={openMapTrace}
                      selectedTraceId={mapSelectedTraceId}
                      pinSelection
                    />
                  )}
                </div>
              </>
            }
            rows={rows}
          />
        ) : (
          rows
        )
      }
      traces={
        <TopicTraceList
          key={
            isSearching ? "search" : (selected?.id ?? listedGroup?.id ?? "all")
          }
          projectId={projectId}
          title={listTitle()}
          description={
            isSearching || !selected || selected.id === UNASSIGNED_TOPIC_ID
              ? undefined
              : selected.description
          }
          swatchColor={
            isSearching ? undefined : (selected?.color ?? listedGroup?.color)
          }
          titleBadge={
            !isSearching && selectedGroup
              ? {
                  text: selectedGroup.name,
                  color: selectedGroup.badgeColor,
                  ownLine: true,
                }
              : undefined
          }
          traces={traces}
          totalCount={listCount()}
          shareOf={
            !isSearching && (selected || listedGroup) ? total : undefined
          }
          matchCount={listMatch ?? undefined}
          tracingTopic={
            resolvedTracingFilters
              ? { facet, filters: resolvedTracingFilters }
              : undefined
          }
          peekView={peekView}
          tracePanelRef={tracePanelRef}
          emptyMessage={
            isSearching || hasTraceFieldFilters || hasOtherFacetFilters
              ? "No matches."
              : undefined
          }
          topicColors={
            new Map(
              [...topics, ...groupedTopics].map((topic) => [
                topic.id,
                topic.color,
              ]),
            )
          }
          labelColors={labelColorsFromGroups(groups)}
          search={{
            projectId,
            facetName: facet.name,
            activeFacetId: facet.facetId,
            topics: searchTopics,
            allFacets: facetsInMap,
            checkTopicValues: traceFilters.checkTopicValues,
            filters: traceFilters.filters,
            onFiltersChange: traceFilters.setFilters,
            searchQuery: traceFilters.searchQuery,
            onSearchQueryChange: traceFilters.setSearchQuery,
            traceFields: traceFieldSuggestions,
          }}
        />
      }
    />
  );
}

type ScatterTopicsViewProps = {
  projectId: string;
  scope: TopicMapScope;
  facet: Facet;
  allFacets?: Facet[];
  mapResult: ComponentProps<typeof ScatterMap>["query"];
  /** The page's trace search and filters, shown above the trace list. */
  traceFilters: TopicTraceFilters;
  /** Off hides unassigned traces from the search results too. */
  showUnassigned: boolean;
  peekView: DataTablePeekViewProps;
  tracePanelRef?: (element: HTMLElement | null) => void;
  useTraces: UseTopicTraces;
  onOpenTrace: (traceId: string) => void;
  /** The user's view of the facet's groups; without groups the map stays flat. */
  groupControls?: TopicGroupControls;
};

const MAP_AND_ROWS_PANEL_IDS = ["map", "rows"];

/** The map above the topic rows; the handle trades map height for more rows. */
function MapAndRowsSplit({ map, rows }: { map: ReactNode; rows: ReactNode }) {
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "topics-scatter-new-map-rows",
    panelIds: MAP_AND_ROWS_PANEL_IDS,
    storage: "local",
  });
  return (
    <ResizablePanelGroup
      orientation="vertical"
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      className="min-h-0 min-w-0 flex-1"
    >
      <ResizablePanel id="map" minSize="30%" className="flex flex-col">
        {map}
      </ResizablePanel>
      <ResizableHandle
        withHandle="hover"
        aria-label="Resize topic map and topics"
      />
      {/* Five rows and the top of the sixth, so the list reads as scrollable. */}
      <ResizablePanel
        id="rows"
        defaultSize="13rem"
        minSize="6rem"
        className="flex flex-col"
      >
        {rows}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

/** One line per topic, with a short bar beside the count. */
function TopicRow({
  topic,
  maxCount,
  value,
  match,
  selected,
  onSelect,
}: {
  topic: TopicDisplay;
  maxCount: number;
  value: { primary: string; secondary: string };
  /** While filters are on, the share of the topic's map dots that match; the bar shows that share. */
  match?: TopicMatch;
  selected: boolean;
  onSelect: () => void;
}) {
  const share = match
    ? match.matched / Math.max(1, match.mapped)
    : Math.min(1, topic.count / maxCount);
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      title={
        match
          ? `${match.matched.toLocaleString()} of ${match.mapped.toLocaleString()} traces on the map match (${Math.round(share * 100)}%)`
          : value.secondary
      }
      className={cn(
        "hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-4 rounded-md px-3 py-1.5 text-left focus-visible:ring-2 focus-visible:outline-hidden",
        selected && "bg-muted",
        match?.matched === 0 && !selected && "opacity-50",
      )}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-sm",
          selected && "font-bold",
          topic.id === UNASSIGNED_TOPIC_ID && "text-muted-foreground",
        )}
        title={topic.name}
      >
        {topic.name}
      </span>
      <span aria-hidden className="bg-muted h-1 w-36 shrink-0 rounded-full">
        <span
          className="block h-full rounded-full"
          style={{
            width: `${share * 100}%`,
            backgroundColor: topic.color,
          }}
        />
      </span>
      {match ? (
        <span className="text-muted-foreground w-20 shrink-0 text-right font-mono text-xs">
          <span className="text-foreground">
            {match.matched.toLocaleString()}
          </span>
          /{match.mapped.toLocaleString()}
        </span>
      ) : (
        <span className="text-muted-foreground w-10 shrink-0 text-right font-mono text-xs">
          {value.primary}
        </span>
      )}
    </button>
  );
}

/** Per topic, the map's dots and how many of them meet the server-side filters. */
function countTopicMatches(
  points: { traceId: string; topicId: string | null }[],
  matches: ReadonlySet<string>,
) {
  const counts = new Map<string, TopicMatch>();
  for (const point of points) {
    const topicId = point.topicId ?? UNASSIGNED_TOPIC_ID;
    const count = counts.get(topicId) ?? { matched: 0, mapped: 0 };
    count.mapped += 1;
    if (matches.has(point.traceId)) count.matched += 1;
    counts.set(topicId, count);
  }
  return counts;
}

/**
 * Highest matching share first, then most matches; topics with too few map
 * dots follow by matches, and Unassigned stays last.
 */
function byMatchRatio(
  topics: TopicDisplay[],
  matches: ReadonlyMap<string, TopicMatch>,
) {
  return topics.toSorted((a, b) => {
    if (a.id === UNASSIGNED_TOPIC_ID) return 1;
    if (b.id === UNASSIGNED_TOPIC_ID) return -1;
    return compareTopicMatches(matches.get(a.id), matches.get(b.id));
  });
}

/** Topics in the scatter colors, by rank; Unassigned stays grey. */
function withScatterColors(topics: TopicDisplay[]) {
  return topics.map((topic, rank) =>
    topic.id === UNASSIGNED_TOPIC_ID
      ? topic
      : { ...topic, color: scatterSwatchColor(rank) },
  );
}

/**
 * The map's topics in the scatter colors. The array only changes with the
 * map or the topic ranking, so a refresh keeps the map's camera and hover.
 */
function useScatterMapTopics(facet: Facet) {
  const mapTopics = facet.map?.topics;
  const rankKey = facet.topics.map((topic) => topic.id).join("\n");
  return useMemo(() => {
    const ranks = new Map(rankKey.split("\n").map((id, rank) => [id, rank]));
    return (mapTopics ?? []).map((topic) => {
      const rank = ranks.get(topic.id);
      return {
        ...topic,
        color:
          rank === undefined
            ? UNASSIGNED_SWATCH_COLOR
            : scatterSwatchColor(rank),
      };
    });
  }, [mapTopics, rankKey]);
}

/**
 * The map's traces that meet trace-field and/or cross-facet filters; undefined
 * while there are none or before the first answer. A changed filter keeps the
 * last highlight until it loads.
 */
function useMapMatches(
  projectId: string,
  runId: string | undefined,
  scope: TopicMapScope,
  traceFilters: FilterState,
  otherFacetTopics: CrossFacetTopicFilter[] | null,
) {
  const impossible = otherFacetTopics === null;
  const hasOtherFacets =
    otherFacetTopics !== null && otherFacetTopics.length > 0;
  const enabled =
    Boolean(runId) &&
    !impossible &&
    (traceFilters.length > 0 || hasOtherFacets);
  const matches = api.topics.mapMatches.useQuery(
    {
      projectId,
      runId: runId ?? "",
      ruleId: scope.ruleId,
      analysisId: scope.analysisId,
      filter: traceFilters,
      otherFacetTopics: hasOtherFacets ? otherFacetTopics : undefined,
    },
    {
      enabled,
      placeholderData: keepPreviousData,
      meta: { silentHttpCodes: [404] },
    },
  );
  const traceIds = enabled ? matches.data?.traceIds : undefined;
  const failed = enabled && matches.isError;
  const ids = useMemo(
    // An impossible filter or a failed match dims every dot rather than lighting traces that may not match.
    () =>
      impossible || failed ? new Set<string>() : traceIds && new Set(traceIds),
    [impossible, failed, traceIds],
  );
  return { ids, error: failed ? matches.error : null };
}

function topicQuery(topicId: string): TopicTraceQuery {
  if (topicId === UNASSIGNED_TOPIC_ID) return { assigned: false };
  return { topicIds: { operator: "any of", values: [topicId] } };
}
