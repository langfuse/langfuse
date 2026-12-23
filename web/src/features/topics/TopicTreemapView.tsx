import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/router";
import { useMediaQuery } from "react-responsive";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import { TopicsEmptyState } from "./TopicsEmptyState";
import {
  type Facet,
  type TopicPeekHost,
  type TopicTracingTarget,
  type TopicTraceQuery,
  type UseTopicTraces,
} from "./facet-topics";
import {
  prepareTopicDisplay,
  UNASSIGNED_TOPIC_ID,
} from "./prepare-topic-display";
import { TopicTreemap } from "./TopicTreemap";
import { TopicGroupTreemap } from "./TopicGroupTreemap";
import { TopicGroupTopicsTable } from "./TopicGroupTopicsTable";
import { topicCountLabel } from "./TopicGroupRail";
import { dayVolume, topicBadges, topicCountAt } from "./topic-change-mock";
import { COMPARE_WINDOW_DAYS } from "./TopicComparePeriods";
import { TopicComparePicker, useComparePeriods } from "./TopicComparePicker";
import {
  prepareTopicGroups,
  topicGroup,
  type TopicGroupControls,
} from "./topic-groups";
import { TopicTraceBanner } from "./TopicTraceBanner";
import { TopicTraceList } from "./TopicTraceList";
import { TopicsSplit } from "./TopicsSplit";
import { facetLabelColors } from "./topic-status-badges";
import { pickedTopicFilters, topicTracingFilters } from "./topic-trace-filters";
import { useTopicsCapture } from "./useTopicsCapture";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/src/components/ui/popover";

type TopicTreemapViewProps = {
  projectId: string;
  facet: Facet;
  peekView: DataTablePeekViewProps;
  /** The page's trace peek; with it, a picked topic's traces open under a banner that steps through them. */
  peekHost?: TopicPeekHost;
  /** Treemap left, traces right on wide screens. */
  sideBySide?: boolean;
  /** Applied to the trace list only when side by side, so the peek matches its width. */
  tracePanelRef?: (element: HTMLElement | null) => void;
  useTraces: UseTopicTraces;
  /** Off leaves unassigned traces out of the all-traces list, as their tile is hidden. */
  showUnassigned?: boolean;
  /** The user's view of the facet's groups; without groups the treemap stays flat. */
  groupControls?: TopicGroupControls;
};

export function TopicTreemapView({
  projectId,
  facet,
  peekView,
  peekHost,
  sideBySide = false,
  tracePanelRef,
  useTraces,
  showUnassigned = true,
  groupControls,
}: TopicTreemapViewProps) {
  const capture = useTopicsCapture();
  // The periods the topic list's change column compares.
  const compare = useComparePeriods();
  const [pick, setPick] = useState<{
    topicId: string;
    openGroupId: string | null;
  } | null>(null);
  const { topics: flatTopics, total } = prepareTopicDisplay(facet, "treemap");
  const groups = groupControls ? prepareTopicGroups(facet, flatTopics) : [];
  // The first shown group starts selected, until the user selects one or none.
  const openGroupId =
    groupControls?.openGroupId === undefined
      ? (groups.find((group) => groupControls?.shownGroupIds.has(group.id))
          ?.id ?? null)
      : groupControls.openGroupId;
  // A pick belongs to the group selection it was made in, so selecting another group drops it.
  const selectedTopicId =
    pick?.openGroupId === openGroupId ? pick.topicId : null;
  const unassigned = flatTopics.find(
    (topic) => topic.id === UNASSIGNED_TOPIC_ID,
  );
  // Grouped, every topic takes its group's color.
  const topics =
    groups.length > 0
      ? [
          ...groups.flatMap((group) => group.topics),
          ...(unassigned ? [unassigned] : []),
        ]
      : flatTopics;
  const selected = topics.find((topic) => topic.id === selectedTopicId);
  const selectedGroup = topicGroup(groups, selected?.id);
  // Unassigned belongs to no group, so picking it shows none selected and lists its traces.
  const unassignedPicked = selected?.id === UNASSIGNED_TOPIC_ID;
  const openGroup = unassignedPicked
    ? undefined
    : groups.find((group) => group.id === openGroupId);
  // A grouped map lists topics: the selected group's, or every group's.
  const listsTopics = groups.length > 0 && !unassignedPicked;
  const listedTopics =
    openGroup?.topics ?? groups.flatMap((group) => group.topics);
  const listedTotal = listedTopics.reduce((sum, topic) => sum + topic.count, 0);
  // Mock data: each listed topic's change and badge, and the list's traces per day.
  const changes = new Map(
    listedTopics.map((topic) => {
      const groupId = topicGroup(groups, topic.id)?.id;
      return [
        topic.id,
        compare.change((daysAgo) => topicCountAt(topic, groupId, daysAgo)),
      ] as const;
    }),
  );
  const badges = topicBadges(listedTopics, changes);
  const dayTotals = Array.from({ length: COMPARE_WINDOW_DAYS }, (_, day) =>
    dayVolume(listedTotal, COMPARE_WINDOW_DAYS - 1 - day),
  );
  const traces = useTraces(listQuery());
  // A picked topic with no traces loaded and an error shows the trace list, which reports it.
  const tracesFailed =
    selected !== undefined && traces.error !== null && traces.rows.length === 0;
  const showsTopicList = listsTopics && !tracesFailed;
  function listQuery(): TopicTraceQuery | null {
    if (selected) return topicQuery(selected.id);
    if (listsTopics) return null;
    return showUnassigned ? {} : { assigned: true };
  }
  const isWide = useMediaQuery({ query: "(min-width: 1024px)" });
  // A picked topic of a grouped map opens its first trace in the peek, once its traces arrive.
  const awaitedTopicId = useRef<string | null>(null);
  // A step past the loaded traces opens its trace once the next page arrives.
  const awaitedStep = useRef<{ index: number; from: string } | null>(null);
  // A picked tile of a flat map, or Unassigned, lists its traces; picking it again clears it.
  function selectTopic(topicId: string) {
    if (topicId !== selectedTopicId)
      capture("topics:topic_selected", {
        view: "treemap",
        surface: "tile",
        isUnassigned: topicId === UNASSIGNED_TOPIC_ID,
      });
    awaitedTopicId.current = null;
    awaitedStep.current = null;
    setPick(topicId === selectedTopicId ? null : { topicId, openGroupId });
  }
  // The traces come from the injected hook, so the peek follows their arrival.
  const { openPeek } = peekView;
  const firstTraceId = traces.rows[0]?.traceId;
  const firstTraceTopicId = traces.rows[0]?.topicId;
  useEffect(() => {
    if (!firstTraceId || !awaitedTopicId.current) return;
    if (firstTraceTopicId !== awaitedTopicId.current) return;
    awaitedTopicId.current = null;
    openPeek?.(firstTraceId);
  }, [firstTraceId, firstTraceTopicId, openPeek]);
  function openTopic(topicId: string, surface: "tile" | "row") {
    if (topicId === selected?.id && firstTraceTopicId === topicId) {
      awaitedStep.current = null;
      if (firstTraceId) openPeek?.(firstTraceId);
      return;
    }
    awaitedTopicId.current = topicId;
    awaitedStep.current = null;
    capture("topics:topic_selected", {
      view: "treemap",
      surface,
      isUnassigned: false,
    });
    setPick({ topicId, openGroupId });
  }
  // The banner steps through the picked topic's loaded traces while one of them is peeked.
  const peekId = useRouter().query.peek;
  const peekIndex = selected
    ? traces.rows.findIndex((row) => row.traceId === peekId)
    : -1;
  const { rows } = traces;
  useEffect(() => {
    const step = awaitedStep.current;
    const row = step ? rows[step.index] : undefined;
    if (!step || !row) return;
    awaitedStep.current = null;
    // Only while the trace the step started from is still open.
    if (peekId === step.from) openPeek?.(row.traceId);
  }, [rows, peekId, openPeek]);
  function stepTo(index: number) {
    const row = traces.rows[index];
    // The next page loads two steps before the end, so "next" rarely runs out; past the end it loads first.
    if (index >= traces.rows.length - 2 && traces.hasMore) traces.loadMore();
    awaitedStep.current =
      !row && traces.hasMore && typeof peekId === "string"
        ? { index, from: peekId }
        : null;
    if (row) openPeek?.(row.traceId);
  }
  function selectGroup(groupId: string | null) {
    awaitedTopicId.current = null;
    awaitedStep.current = null;
    setPick(null);
    groupControls?.openGroup(groupId === openGroup?.id ? null : groupId);
  }
  const horizontal = sideBySide && isWide;
  if (facet.topics.length === 0) {
    return <TopicsEmptyState />;
  }
  return (
    <>
      {selected && showsTopicList && peekHost && (
        // The peek opens as wide as this: 60% of the window, so the map and the topic list stay in view beside the trace.
        <div
          ref={peekHost.widthTargetRef}
          aria-hidden
          className="top-banner-offset pointer-events-none invisible fixed right-0 h-0 w-[60vw]"
        />
      )}
      {selected &&
        peekIndex >= 0 &&
        peekHost?.bannerSlot &&
        createPortal(
          <TopicTraceBanner
            topicName={selected.name}
            topicColor={unassignedPicked ? undefined : selected.color}
            groupName={selectedGroup?.name}
            total={selected.count}
            index={peekIndex}
            loaded={traces.rows.length}
            hasMore={traces.hasMore}
            isLoadingMore={traces.isLoadingMore}
            onStep={stepTo}
          />,
          peekHost.bannerSlot,
        )}
      <TopicsSplit
        id="topics-treemap-split"
        orientation={horizontal ? "horizontal" : "vertical"}
        defaultTopicsSize={horizontal ? "60%" : "50%"}
        topics={
          groupControls && groups.length > 0 ? (
            <TopicGroupTreemap
              total={total}
              groups={groups}
              unassigned={unassigned}
              controls={{
                ...groupControls,
                openGroupId: openGroup?.id ?? null,
                openGroup: selectGroup,
              }}
              selectedTopicId={selected?.id ?? null}
              onSelectTopic={(topicId) =>
                topicId === UNASSIGNED_TOPIC_ID
                  ? selectTopic(topicId)
                  : openTopic(topicId, "tile")
              }
            />
          ) : (
            <TopicTreemap
              total={total}
              topics={topics}
              selectedTopicId={selected?.id ?? null}
              onSelectTopic={selectTopic}
            />
          )
        }
        traces={
          showsTopicList ? (
            <section
              aria-label="Topics"
              ref={horizontal ? tracePanelRef : undefined}
              className="flex min-h-0 min-w-0 flex-1 flex-col"
            >
              <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 pb-2">
                <h3 className="flex min-w-0 items-baseline gap-2">
                  <span
                    className="min-w-0 truncate text-lg font-bold"
                    title={openGroup?.name}
                  >
                    {openGroup?.name ?? "All topics"}
                  </span>
                  <span className="text-muted-foreground relative -top-px shrink-0 font-mono text-xs whitespace-nowrap">
                    {topicCountLabel(listedTopics.length)}
                    <MetaDot />
                    {listedTotal.toLocaleString()} traces
                  </span>
                </h3>
                {/* Presets and the timeline in one picker: a preset places A and B, dragging makes it custom. */}
                <Popover
                  onOpenChange={(open) => {
                    if (!open) compare.setHovered(null);
                  }}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="bg-secondary text-foreground hover:bg-secondary/80 focus-visible:ring-ring ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-2.5 text-sm whitespace-nowrap focus-visible:ring-2 focus-visible:outline-hidden"
                    >
                      Compare to {compare.label}
                      <DropdownIndicator />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    // Focus stays off the chart, which would mark its first day as active.
                    onOpenAutoFocus={(event) => event.preventDefault()}
                    className="max-w-[calc(100vw-2rem)] min-w-0 p-0"
                  >
                    <TopicComparePicker compare={compare} totals={dayTotals} />
                  </PopoverContent>
                </Popover>
              </div>
              <TopicGroupTopicsTable
                label={openGroup ? `Topics in ${openGroup.name}` : "All topics"}
                topics={listedTopics}
                changes={changes}
                badges={badges}
                changeTitle={compare.changeTitle}
                groupOf={(topicId) => topicGroup(groups, topicId)}
                showGroup={!openGroup}
                selectedTopicId={selected?.id ?? null}
                onSelectTopic={(topicId) => openTopic(topicId, "row")}
              />
            </section>
          ) : (
            <TopicTraceList
              key={selected?.id ?? "all"}
              rowHeightKey="topicTracesTreemap"
              projectId={projectId}
              title={selected?.name ?? "All traces"}
              description={
                !selected || selected.id === UNASSIGNED_TOPIC_ID
                  ? undefined
                  : selected.description
              }
              swatchColor={selected?.color}
              traces={traces}
              totalCount={selected?.count ?? facet.counts.total}
              shareOf={selected ? total : undefined}
              tracingTopic={treemapTracingTarget(
                facet,
                selected?.id,
                showUnassigned,
              )}
              topicColors={
                new Map(topics.map((topic) => [topic.id, topic.color]))
              }
              labelColors={facetLabelColors(facet, groups)}
              peekView={peekView}
              tracePanelRef={horizontal ? tracePanelRef : undefined}
            />
          )
        }
      />
    </>
  );
}

/** A dot between the parts of a count line. */
function MetaDot() {
  return (
    <span
      aria-hidden
      className="bg-muted-foreground/40 relative -top-px mx-2 inline-block size-1 rounded-full align-middle"
    />
  );
}

function topicQuery(topicId: string): TopicTraceQuery {
  if (topicId === UNASSIGNED_TOPIC_ID) return { assigned: false };
  return { topicIds: { operator: "any of", values: [topicId] } };
}

function treemapTracingTarget(
  facet: Facet,
  selectedId: string | undefined,
  showUnassigned: boolean,
): TopicTracingTarget | undefined {
  // A picked unassigned tile has no topic filter, so it gets no link.
  if (selectedId === UNASSIGNED_TOPIC_ID) return undefined;
  const picked = selectedId ? pickedTopicFilters(facet.name, selectedId) : [];
  const filters = topicTracingFilters(picked, null, facet, [facet], {
    assignedOnly: !showUnassigned,
  });
  return filters ? { facet, filters } : undefined;
}
