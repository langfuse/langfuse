import { type ComponentProps, useMemo, useRef } from "react";
import { CircleAlert, EyeOff } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { TopicsCenteredState } from "./TopicsCenteredState";
import { Spinner } from "@/src/components/layouts/Spinner";
import { cn } from "@/src/utils/tailwind";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { api, type RouterOutputs } from "@/src/utils/api";
import { ScatterTopicsView } from "./scatter/ScatterTopicsView";
import { TopicTreemapView } from "./TopicTreemapView";
import {
  type MobileTopicsVisualization,
  type TopicsResultsView,
  useMobileTopicsVisualization,
} from "./TopicsResultsViewSelect";
import type { useTopicTraceFilters } from "./useTopicTraceFilters";
import { useIsHandheld } from "@/src/hooks/use-mobile";
import useSessionStorage from "@/src/components/useSessionStorage";
import { useAppRootDefaultEligible } from "@/src/features/events/hooks/useAppRootDefault";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { MobileTopicsView } from "./MobileTopicsView";
import { type TopicsActions } from "./prepare-topics-actions";
import { partitionTopicTraceFilters } from "./topic-trace-filters";
import {
  defaultVisibleTopicLabels,
  facetForVisibleLabels,
  facetWithoutUnassigned,
  mapForVisibleLabels,
  mapWithoutUnassigned,
  UNASSIGNED_TOPIC_ID,
} from "./prepare-topic-display";
import { useTopicsCapture } from "./useTopicsCapture";
import { useViewCapture } from "@/src/features/posthog-analytics/useViewCapture";
import { TopicCategoryFilter } from "./TopicCategoryFilter";
import {
  FacetTraceSource,
  useFacetTopicTraces,
  type TopicMapScope,
} from "./useFacetTopicTraces";

export function CurrentTopics({
  projectId,
  scope,
  result,
  selectedFacetId,
  view,
  tracePanelRef,
  traceFilters,
  showUnassigned,
  mapActions,
  visibleLabelsByFacet,
  onVisibleLabelsChange,
}: CurrentTopicsProps) {
  const selectedFacet = result.data?.facets.find(
    (facet) => facet.facetId === selectedFacetId,
  );
  const empty =
    !result.isLoading && !result.error && result.data?.facets.length === 0;
  const capture = useTopicsCapture();
  const facets = result.data?.facets ?? [];
  const topicCount = facets.reduce(
    (sum, facet) =>
      sum +
      facet.topics.filter((topic) => topic.id !== UNASSIGNED_TOPIC_ID).length,
    0,
  );
  const mapKind = scope.analysisId ? "analysis" : "rule";
  const mapKey = `${mapKind}:${scope.analysisId ?? scope.ruleId ?? "default"}`;
  // A map switch keeps the previous map's results until its own arrive.
  useViewCapture(
    topicCount > 0 && !result.isPlaceholderData ? mapKey : null,
    () =>
      capture("topics:map_viewed", {
        mapKind,
        topicCount,
        facetCount: facets.length,
      }),
  );
  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden",
        empty && "hidden",
      )}
    >
      {result.error && (
        <TopicsCenteredState
          icon={<CircleAlert size="lg" color="destructive" aria-hidden />}
          title={
            scope.analysisId ? "Couldn’t load this map" : "Couldn’t load topics"
          }
          body={result.error.message}
        />
      )}
      {result.isLoading && <Spinner message="Loading topics" />}
      {selectedFacet && (
        <CurrentFacet
          key={projectId}
          projectId={projectId}
          scope={scope}
          facet={selectedFacet}
          allFacets={facets}
          view={view}
          tracePanelRef={tracePanelRef}
          traceFilters={traceFilters}
          showUnassigned={showUnassigned}
          mapActions={mapActions}
          visibleLabelsByFacet={visibleLabelsByFacet}
          onVisibleLabelsChange={onVisibleLabelsChange}
        />
      )}
    </section>
  );
}

function CurrentFacet({
  projectId,
  scope,
  facet: resultFacet,
  allFacets,
  view,
  tracePanelRef,
  traceFilters,
  showUnassigned,
  mapActions,
  visibleLabelsByFacet,
  onVisibleLabelsChange,
}: CurrentFacetProps) {
  const isHandheld = useIsHandheld();
  const mobileVisualization = useMobileTopicsVisualization();
  const categories = useMemo(
    () => resultFacet.labelDefinition?.categories ?? [],
    [resultFacet.labelDefinition?.categories],
  );
  const hasCategories = categories.length > 0;
  const visibleLabels = hasCategories
    ? (visibleLabelsByFacet[resultFacet.facetId] ??
      defaultVisibleTopicLabels(resultFacet))
    : undefined;
  const allCategoriesVisible =
    !hasCategories ||
    (visibleLabels !== undefined &&
      visibleLabels.length === categories.length &&
      categories.every((category) => visibleLabels.includes(category)));
  const activeLabelsFilter =
    hasCategories && !allCategoriesVisible ? visibleLabels : undefined;
  const showAllLabels = () =>
    onVisibleLabelsChange(resultFacet.facetId, [...categories]);

  // Only the Map view needs the run's projection.
  const mapQuery = useCurrentTopicMap(
    projectId,
    ["map", "scatter"].includes(isHandheld ? mobileVisualization.view : view)
      ? resultFacet.map?.runId
      : undefined,
  );
  // Stable identities keep the map camera and grid layout across re-renders.
  const facet = useMemo(() => {
    const labeled = facetForVisibleLabels(resultFacet, activeLabelsFilter);
    return showUnassigned ? labeled : facetWithoutUnassigned(labeled);
  }, [resultFacet, activeLabelsFilter, showUnassigned]);

  const { ruleId, analysisId } = scope;
  const { isV4 } = useReadPath();
  const defaultToRootObservations = useAppRootDefaultEligible({
    enabled: isV4 && !analysisId,
    projectId,
  });
  const traceSource = useMemo(
    () => ({
      projectId,
      facetId: facet.facetId,
      ruleId,
      analysisId,
      defaultToRootObservations,
      labels: activeLabelsFilter,
      categories: hasCategories ? categories : undefined,
    }),
    [
      projectId,
      facet.facetId,
      ruleId,
      analysisId,
      defaultToRootObservations,
      activeLabelsFilter,
      hasCategories,
      categories,
    ],
  );
  const mapData = useMemo(() => {
    if (!mapQuery.data) return mapQuery.data;
    const labeled = mapForVisibleLabels(mapQuery.data, activeLabelsFilter);
    return showUnassigned ? labeled : mapWithoutUnassigned(labeled);
  }, [mapQuery.data, activeLabelsFilter, showUnassigned]);
  const mapResult = { data: mapData, error: mapQuery.error };
  const peekNavigation = usePeekNavigation({
    tableName: "topics-traces",
    isV4: true,
    queryParams: ["observation", "display", "timestamp", "traceId"],
  });
  const peekView = { itemType: "TRACE" as const, ...peekNavigation };
  const hiddenByCategoryFilter =
    hasCategories && resultFacet.topics.length > 0 && facet.topics.length === 0;
  return (
    <FacetTraceSource.Provider value={traceSource}>
      {isHandheld && hasCategories && visibleLabels && (
        <div className="flex shrink-0 px-4 py-2">
          <TopicCategoryFilter
            categories={categories}
            defaultHidden={resultFacet.labelDefinition?.hiddenLabels}
            visibleLabels={visibleLabels}
            labelCounts={resultFacet.labelCounts}
            onChange={(labels) =>
              onVisibleLabelsChange(resultFacet.facetId, labels)
            }
          />
        </div>
      )}
      {hiddenByCategoryFilter ? (
        <TopicsCenteredState
          icon={<EyeOff size="lg" color="muted" aria-hidden />}
          title="No categories selected"
          body="Pick one or more categories to view their topics and traces."
        >
          <Button
            text="Show all categories"
            variant="secondary"
            size="sm"
            onClick={showAllLabels}
          />
        </TopicsCenteredState>
      ) : (
        renderView()
      )}
    </FacetTraceSource.Provider>
  );
  function renderView() {
    if (isHandheld)
      return (
        <MobileTopics
          projectId={projectId}
          facet={facet}
          allFacets={allFacets}
          view={mobileVisualization.view}
          onViewChange={mobileVisualization.onViewChange}
          mapResult={mapResult}
          traceFilters={traceFilters}
          onOpenTrace={peekNavigation.openPeek}
          showUnassigned={showUnassigned}
          mapActions={mapActions}
        />
      );
    if (view === "scatter")
      return (
        <ScatterTopicsView
          key={facet.facetId}
          projectId={projectId}
          scope={scope}
          facet={facet}
          allFacets={allFacets}
          mapResult={mapResult}
          traceFilters={traceFilters}
          showUnassigned={showUnassigned}
          peekView={peekView}
          tracePanelRef={tracePanelRef}
          useTraces={useFacetTopicTraces}
          onOpenTrace={peekNavigation.openPeek}
        />
      );
    return (
      <TopicTreemapView
        key={facet.facetId}
        projectId={projectId}
        facet={facet}
        peekView={peekView}
        useTraces={useFacetTopicTraces}
        showUnassigned={showUnassigned}
      />
    );
  }
}

function MobileTopics({
  projectId,
  facet,
  allFacets,
  view,
  onViewChange,
  mapResult,
  traceFilters,
  onOpenTrace,
  showUnassigned,
  mapActions,
}: Pick<
  CurrentFacetProps,
  | "projectId"
  | "facet"
  | "allFacets"
  | "traceFilters"
  | "showUnassigned"
  | "mapActions"
> & {
  view: MobileTopicsVisualization;
  onViewChange: ComponentProps<typeof MobileTopicsView>["onViewChange"];
  mapResult: ComponentProps<typeof MobileTopicsView>["mapResult"];
  onOpenTrace: (traceId: string) => void;
}) {
  const { isV4 } = useReadPath();
  const [selectedTraceId, setSelectedTraceId] = useMobileTraceSelection(
    projectId,
    facet.facetId,
  );
  // Mobile filters by the active facet and assignment only; trace filters wait for desktop,
  // while hidden sibling-facet filters are dropped on edit so Mobile cannot trap invisible filters.
  const { activeFacetFilters, traceFieldFilters } = partitionTopicTraceFilters(
    traceFilters.filters,
    facet,
    allFacets,
  );
  return (
    <MobileTopicsView
      projectId={projectId}
      facet={facet}
      view={view}
      onViewChange={onViewChange}
      mapResult={mapResult}
      filters={activeFacetFilters}
      searchQuery={traceFilters.searchQuery}
      onFiltersChange={(filters) =>
        traceFilters.setFilters([...filters, ...traceFieldFilters])
      }
      onSearchQueryChange={traceFilters.setSearchQuery}
      selectedTraceId={selectedTraceId}
      onSelectTrace={setSelectedTraceId}
      onOpenTrace={onOpenTrace}
      isV4={isV4}
      useTraces={useFacetTopicTraces}
      showUnassigned={showUnassigned}
      mapActions={mapActions}
    />
  );
}

export function useCurrentTopics({
  projectId,
  running,
  pollForSummaries = false,
  refreshAfter,
  ruleId,
  enabled = true,
}: {
  projectId: string;
  running: boolean;
  pollForSummaries?: boolean;
  refreshAfter: number;
  /** Scopes topics to one rule's map; omitted means every rule. */
  ruleId?: string;
  enabled?: boolean;
}) {
  const utils = api.useUtils();
  const tracesResetFor = useRef(refreshAfter);
  return useQuery({
    queryKey: [
      ...getQueryKey(api.topics.currentResults, { projectId, ruleId }, "query"),
      // A completed status needs a new request, even if an older poll is in flight.
      running ? 0 : refreshAfter,
    ],
    queryFn: async ({ signal }) => {
      const results = await utils.client.topics.currentResults.query(
        { projectId, ruleId },
        { signal },
      );
      // A completed run restarts trace lists at their first page; polls keep loaded pages.
      if (!running && tracesResetFor.current !== refreshAfter) {
        tracesResetFor.current = refreshAfter;
        utils.topics.traces.reset();
      }
      // Kept results stay on screen while another map loads; this names their map.
      return { ...results, fetchedForRuleId: ruleId ?? null };
    },
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      if (running) return 3000;
      return pollForSummaries && !query.state.data?.hasStoredSummaries
        ? 10000
        : false;
    },
    enabled,
    meta: { toastOperation: "topics.load", silentHttpCodes: [404] },
  });
}

type CurrentTopicsProps = {
  projectId: string;
  scope: TopicMapScope;
  /** Current topics of a rule, or one analysis run's snapshot. */
  result: {
    data: { facets: Facet[] } | undefined;
    isLoading: boolean;
    isPlaceholderData?: boolean;
    error: { message: string } | null;
  };
  selectedFacetId: string | undefined;
  view: TopicsResultsView;
  tracePanelRef?: (element: HTMLElement | null) => void;
  traceFilters: ReturnType<typeof useTopicTraceFilters>;
  showUnassigned: boolean;
  /** Offered on phones under an empty topic list. */
  mapActions: TopicsActions;
  /** Categories picked per facet; facets without an entry show their defaults. */
  visibleLabelsByFacet: Readonly<Record<string, string[]>>;
  onVisibleLabelsChange: (facetId: string, labels: string[]) => void;
};

type CurrentFacetProps = {
  projectId: string;
  scope: TopicMapScope;
  facet: Facet;
  allFacets: Facet[];
  view: TopicsResultsView;
  tracePanelRef?: (element: HTMLElement | null) => void;
  traceFilters: ReturnType<typeof useTopicTraceFilters>;
  showUnassigned: boolean;
  /** Offered on phones under an empty topic list. */
  mapActions: TopicsActions;
  /** Categories picked per facet; facets without an entry show their defaults. */
  visibleLabelsByFacet: Readonly<Record<string, string[]>>;
  onVisibleLabelsChange: (facetId: string, labels: string[]) => void;
};

type Facet = RouterOutputs["topics"]["currentResults"]["facets"][number];

function useMobileTraceSelection(projectId: string, facetId: string) {
  const [selection, setSelection] = useSessionStorage<{
    facetId: string;
    traceId: string | null;
  }>(`topics-mobile-selected-trace:${projectId}`, { facetId, traceId: null });
  const traceId = selection.facetId === facetId ? selection.traceId : null;
  if (selection.facetId !== facetId) {
    setSelection({ facetId, traceId: null });
  }
  return [
    traceId,
    (nextTraceId: string | null) =>
      setSelection({ facetId, traceId: nextTraceId }),
  ] as const;
}

function useCurrentTopicMap(projectId: string, runId: string | undefined) {
  return api.topics.map.useQuery(
    { projectId, runId: runId ?? "" },
    { enabled: Boolean(runId), meta: { silentHttpCodes: [404] } },
  );
}

/** @internal */
export const __test = { useCurrentTopics, useMobileTraceSelection };
