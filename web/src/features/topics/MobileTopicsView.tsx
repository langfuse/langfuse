import { useContext, useMemo, useState, type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  type Facet,
  type UseTopicTraces,
  orderedFacetTopics,
  topicTracesHref,
  useTracesWithSelection,
} from "./facet-topics";
import {
  filterTopicTraces,
  partitionTopicTraceFilters,
  pickedTopicFilters,
  topicTracingFilters,
} from "./topic-trace-filters";
import { TopicMobileList } from "./TopicMobileList";
import { TopicsEmptyActions } from "./TopicsEmptyActions";
import { type TopicsActions } from "./prepare-topics-actions";
import { TopicMobileTraceList } from "./TopicMobileTraceList";
import { MobileTopicVisualization } from "./MobileTopicVisualization";
import { TopicsTraceToolbar } from "./TopicsTraceToolbar";
import { prepareMobileTopics } from "./prepare-mobile-topics";
import { UNASSIGNED_TOPIC_ID } from "./prepare-topic-display";
import { prepareTopicGroups } from "./topic-groups";
import { facetLabelColors } from "./topic-status-badges";
import { FacetTraceSource } from "./useFacetTopicTraces";
import { type MobileTopicsVisualization } from "./TopicsResultsViewSelect";
import { useTopicsCapture } from "./useTopicsCapture";

const VISUALIZATIONS = [
  { value: "map", label: "Scatter" },
  { value: "treemap", label: "Treemap" },
] as const;

type MobileTopicsViewProps = {
  projectId: string;
  facet: Facet;
  view: ComponentProps<typeof MobileTopicVisualization>["view"];
  onViewChange: (view: MobileTopicsVisualization) => void;
  mapResult: ComponentProps<typeof MobileTopicVisualization>["mapResult"];
  filters: FilterState;
  checkTopicValues?: boolean;
  searchQuery: string | null;
  onFiltersChange: (filters: FilterState) => void;
  onSearchQueryChange: (query: string | null) => void;
  selectedTraceId: string | null;
  onSelectTrace: (traceId: string | null) => void;
  onOpenTrace: (traceId: string) => void;
  isV4: boolean;
  useTraces: UseTopicTraces;
  showUnassigned: boolean;
  /** Offered under an empty topic list. */
  mapActions: TopicsActions;
};

/** Local navigation only; query data and persisted filters stay with the caller. */
export function MobileTopicsView({
  projectId,
  facet,
  view,
  onViewChange,
  mapResult,
  filters,
  checkTopicValues,
  searchQuery,
  onFiltersChange,
  onSearchQueryChange,
  selectedTraceId,
  onSelectTrace,
  onOpenTrace,
  isV4,
  useTraces,
  showUnassigned,
  mapActions,
}: MobileTopicsViewProps) {
  const capture = useTopicsCapture();
  const [navigation, setNavigation] = useState({
    view,
    panel: filters.length > 0 || searchQuery ? "traces" : "topics",
  });
  if (navigation.view !== view) {
    setNavigation({ view, panel: "visualization" });
  }
  function showPanel(panel: string) {
    setNavigation({ view, panel });
  }
  const { topics, selectedTopicId, selectedTopic, traceQuery } =
    prepareMobileTopics(facet, view, filters, searchQuery, showUnassigned);
  const labelColors = useMemo(
    () =>
      facetLabelColors(
        facet,
        prepareTopicGroups(
          facet,
          topics,
          view === "map" ? "scatter" : "treemap",
        ),
      ),
    [facet, topics, view],
  );
  const traces = useTracesWithSelection(useTraces, traceQuery, selectedTraceId);
  const visible = traces.rows;
  const mapPoints =
    mapResult.data?.status === "ready" ? mapResult.data.points : null;
  // The map highlights its own points that match the filters.
  const searchTopics = useMemo(() => orderedFacetTopics(facet), [facet]);
  const searchFacets = useMemo(() => [facet], [facet]);
  const matchingTraceKey = useMemo(() => {
    if (!(filters.length > 0 || searchQuery?.trim()) || !mapPoints) return null;
    const names = new Map(searchTopics.map((topic) => [topic.id, topic.name]));
    return JSON.stringify(
      filterTopicTraces(
        mapPoints.map((point) => ({
          ...point,
          topicName: point.topicId ? (names.get(point.topicId) ?? null) : null,
        })),
        filters,
        searchQuery,
        { name: facet.name, topics: searchTopics },
      )
        .map((row) => row.traceId)
        .sort(),
    );
  }, [filters, searchQuery, mapPoints, searchTopics, facet.name]);
  // Map frame identity follows matching IDs, preserving tap previews across refreshes.
  const matchingTraceIds = useMemo(
    () =>
      matchingTraceKey === null
        ? undefined
        : new Set<string>(JSON.parse(matchingTraceKey)),
    [matchingTraceKey],
  );
  const traceSource = useContext(FacetTraceSource);
  // Mobile lists the active facet only, so sibling-facet filters stay out of the link too.
  const isAnalysis = Boolean(traceSource?.analysisId);
  const { activeFacetFilters, traceFieldFilters } = partitionTopicTraceFilters(
    filters,
    facet,
    [facet],
  );
  const tracingFilters = isAnalysis
    ? undefined
    : topicTracingFilters(
        [...activeFacetFilters, ...traceFieldFilters],
        searchQuery,
        facet,
        [facet],
        { assignedOnly: !showUnassigned },
      );
  const tracingHref = topicTracesHref(
    projectId,
    isV4,
    tracingFilters ? { facet, filters: tracingFilters } : undefined,
    traceSource?.defaultToRootObservations,
  );

  function showAllTraces() {
    onFiltersChange([]);
    onSearchQueryChange(null);
    showPanel("traces");
  }
  function selectTopic(
    topicId: string | null,
    surface: "tile" | "row" | "map",
  ) {
    if (topicId === null) {
      onFiltersChange([]);
      onSearchQueryChange(null);
      return;
    }
    capture("topics:topic_selected", {
      view: view === "map" ? "mobile_map" : "mobile_treemap",
      surface,
      isUnassigned: topicId === UNASSIGNED_TOPIC_ID,
    });
    onFiltersChange(
      pickedTopicFilters(
        facet.name,
        topicId === UNASSIGNED_TOPIC_ID ? null : topicId,
      ),
    );
    onSearchQueryChange(null);
    showPanel("traces");
  }
  function selectTrace(traceId: string | null) {
    // A point outside the filters clears them; one inside is pinned once loaded.
    if (
      traceId !== null &&
      matchingTraceIds &&
      !matchingTraceIds.has(traceId)
    ) {
      onFiltersChange([]);
      onSearchQueryChange(null);
    }
    onSelectTrace(traceId);
    if (traceId !== null) showPanel("traces");
  }
  function openTrace(traceId: string) {
    onSelectTrace(traceId);
    onOpenTrace(traceId);
  }

  return (
    <div className="ph-no-capture flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <Tabs value={navigation.panel} onValueChange={showPanel} layout="fill">
        <Tabs.List variant="underline" layout="full" aria-label="Topics panels">
          <Tabs.Trigger value="topics" label="Topics" />
          <Tabs.Trigger value="traces" label="Traces" />
          <Tabs.Trigger value="visualization" label="Visualize" />
        </Tabs.List>
        <Tabs.Content value="topics" layout="fill">
          <TopicMobileList
            topics={topics}
            totalCount={facet.counts.total}
            selectedTopicId={selectedTopicId}
            onSelectTopic={(topicId) => selectTopic(topicId, "row")}
            onShowAllTraces={showAllTraces}
          />
          {facet.topics.length === 0 ? (
            <div className="shrink-0 border-t p-3">
              <TopicsEmptyActions actions={mapActions} />
            </div>
          ) : null}
        </Tabs.Content>
        <Tabs.Content value="traces" layout="fill">
          <section
            aria-label="Topic traces"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <TopicMobileTraceList
              key={facet.facetId}
              filterKey={JSON.stringify([filters, searchQuery])}
              traces={traces}
              labelColors={labelColors}
              selectedTraceId={selectedTraceId}
              onOpenTrace={openTrace}
            >
              <div className="shrink-0 border-b px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 flex-1 text-sm font-bold [overflow-wrap:anywhere]">
                    {selectedTopic?.name ?? "Trace summaries"}
                  </h3>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    ~
                    {(
                      selectedTopic?.count ?? facet.counts.total
                    ).toLocaleString()}{" "}
                    traces
                  </span>
                </div>
                {selectedTopic?.description && (
                  <p className="text-muted-foreground mt-1 line-clamp-3 text-sm [overflow-wrap:anywhere]">
                    {selectedTopic.description}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {(filters.length > 0 || searchQuery) && (
                    <Button
                      text="Show all traces"
                      variant="ghost"
                      size="sm"
                      onClick={showAllTraces}
                    />
                  )}
                  {tracingHref && (
                    <Button
                      text="Open in Tracing"
                      href={tracingHref}
                      variant="secondary"
                      size="sm"
                    />
                  )}
                </div>
              </div>
              <TopicsTraceToolbar
                projectId={projectId}
                facetName={facet.name}
                allFacets={searchFacets}
                checkTopicValues={checkTopicValues}
                topics={searchTopics}
                filters={filters}
                onFiltersChange={onFiltersChange}
                searchQuery={searchQuery}
                onSearchQueryChange={onSearchQueryChange}
              />
            </TopicMobileTraceList>
          </section>
        </Tabs.Content>
        <Tabs.Content value="visualization" layout="fill">
          <div className="flex shrink-0 items-center border-b p-2">
            <div className="w-40">
              <SelectInput
                aria-label="Visualization"
                placeholder="Visualization"
                value={view}
                onValueChange={onViewChange}
                options={[...VISUALIZATIONS]}
                noCapture
              />
            </div>
          </div>
          <MobileTopicVisualization
            facet={facet}
            treemapTopics={topics}
            view={view}
            mapResult={mapResult}
            selectedTopicId={selectedTopicId}
            selectedTraceId={
              visible.some((row) => row.traceId === selectedTraceId)
                ? selectedTraceId
                : null
            }
            matchingTraceIds={matchingTraceIds}
            onSelectTopic={(topicId) =>
              selectTopic(topicId, view === "map" ? "map" : "tile")
            }
            onSelectTrace={selectTrace}
          />
        </Tabs.Content>
      </Tabs>
    </div>
  );
}
