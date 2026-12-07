import { useState } from "react";
import { useMediaQuery } from "react-responsive";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import { TopicsEmptyState } from "./TopicsEmptyState";
import {
  type Facet,
  type TopicTracingTarget,
  type TopicTraceQuery,
  type UseTopicTraces,
} from "./facet-topics";
import {
  prepareTopicDisplay,
  UNASSIGNED_TOPIC_ID,
} from "./prepare-topic-display";
import { TopicTreemap } from "./TopicTreemap";
import { TopicDiffHeaderBadge } from "./time-diff/TopicDiffHeaderBadge";
import { orderByDiff, type TopicResultsDiff } from "./time-diff/topic-run-diff";
import { TopicTraceList } from "./TopicTraceList";
import { TopicsSplit } from "./TopicsSplit";
import { pickedTopicFilters, topicTracingFilters } from "./topic-trace-filters";
import { useTopicsCapture } from "./useTopicsCapture";

type TopicTreemapViewProps = {
  projectId: string;
  facet: Facet;
  peekView: DataTablePeekViewProps;
  /** Treemap left, traces right on wide screens. */
  sideBySide?: boolean;
  /** Applied to the trace list only when side by side, so the peek matches its width. */
  tracePanelRef?: (element: HTMLElement | null) => void;
  useTraces: UseTopicTraces;
  /** Off leaves unassigned traces out of the all-traces list, as their tile is hidden. */
  showUnassigned?: boolean;
  /** Change since a baseline run: tile indicators, tile order and the selected topic's badge. */
  diff?: TopicResultsDiff;
};

export function TopicTreemapView({
  projectId,
  facet,
  peekView,
  sideBySide = false,
  tracePanelRef,
  useTraces,
  showUnassigned = true,
  diff,
}: TopicTreemapViewProps) {
  const capture = useTopicsCapture();
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const display = prepareTopicDisplay(facet, "treemap");
  const { total } = display;
  const topics = diff
    ? orderByDiff(display.topics, diff.topics, diff.sort)
    : display.topics;
  // No tile picked lists every trace; picking a tile again clears it.
  const selected = topics.find((topic) => topic.id === selectedTopicId);
  const allTraces = showUnassigned ? {} : { assigned: true };
  const traces = useTraces(selected ? topicQuery(selected.id) : allTraces);
  const isWide = useMediaQuery({ query: "(min-width: 1024px)" });
  const horizontal = sideBySide && isWide;
  function selectedDiffBadge() {
    const selectedDiff = selected && diff?.topics.get(selected.id);
    if (!selected || !diff || !selectedDiff) return undefined;
    return (
      <TopicDiffHeaderBadge
        diff={selectedDiff}
        share={total > 0 ? selected.count / total : 0}
        baselineRun={diff.baselineRun}
        activeRunId={diff.activeRunId}
        color={selected.color}
        onSelectRun={diff.onSelectRun}
      />
    );
  }
  if (facet.topics.length === 0) {
    return <TopicsEmptyState />;
  }
  return (
    <TopicsSplit
      id="topics-treemap-split"
      orientation={horizontal ? "horizontal" : "vertical"}
      defaultTopicsSize={horizontal ? "60%" : "50%"}
      topics={
        <TopicTreemap
          total={total}
          topics={topics}
          selectedTopicId={selected?.id ?? null}
          diff={diff}
          onSelectTopic={(topicId) => {
            if (topicId !== selectedTopicId)
              capture("topics:topic_selected", {
                view: "treemap",
                surface: "tile",
                isUnassigned: topicId === UNASSIGNED_TOPIC_ID,
              });
            setSelectedTopicId(topicId === selectedTopicId ? null : topicId);
          }}
        />
      }
      traces={
        <TopicTraceList
          key={selected?.id ?? "all"}
          rowHeightKey="topicTracesTreemap"
          projectId={projectId}
          title={selected ? selected.name : "All traces"}
          description={
            !selected || selected.id === UNASSIGNED_TOPIC_ID
              ? undefined
              : selected.description
          }
          swatchColor={selected?.color}
          traces={traces}
          totalCount={selected ? selected.count : facet.counts.total}
          tracingTopic={treemapTracingTarget(
            facet,
            selected?.id,
            showUnassigned,
          )}
          topicColors={new Map(topics.map((topic) => [topic.id, topic.color]))}
          peekView={peekView}
          tracePanelRef={horizontal ? tracePanelRef : undefined}
          divider="none"
          headerBadge={selectedDiffBadge()}
        />
      }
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
  const filters = topicTracingFilters(
    selectedId ? pickedTopicFilters(facet.name, selectedId) : [],
    null,
    facet,
    [facet],
    { assignedOnly: !showUnassigned },
  );
  return filters ? { facet, filters } : undefined;
}
