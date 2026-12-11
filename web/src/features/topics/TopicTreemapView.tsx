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
import { TopicGroupTreemap } from "./TopicGroupTreemap";
import {
  prepareTopicGroups,
  topicGroup,
  type TopicGroupControls,
} from "./topic-groups";
import { TopicTraceList } from "./TopicTraceList";
import { TopicsSplit } from "./TopicsSplit";
import {
  pickedTopicFilters,
  topicsFilters,
  topicTracingFilters,
} from "./topic-trace-filters";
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
  /** The user's view of the facet's groups; without groups the treemap stays flat. */
  groupControls?: TopicGroupControls;
};

export function TopicTreemapView({
  projectId,
  facet,
  peekView,
  sideBySide = false,
  tracePanelRef,
  useTraces,
  showUnassigned = true,
  groupControls,
}: TopicTreemapViewProps) {
  const capture = useTopicsCapture();
  // A pick belongs to the group view it was made in, so switching groups drops it.
  const openGroupId = groupControls?.openGroupId ?? null;
  const [pick, setPick] = useState<{
    topicId: string;
    openGroupId: string | null;
  } | null>(null);
  const selectedTopicId =
    pick?.openGroupId === openGroupId ? pick.topicId : null;
  const { topics: flatTopics, total } = prepareTopicDisplay(facet, "treemap");
  const groups = groupControls ? prepareTopicGroups(facet, flatTopics) : [];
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
  // No tile picked lists the open group's traces, else every trace; picking a tile again clears it.
  const selected = topics.find((topic) => topic.id === selectedTopicId);
  const selectedGroup = topicGroup(groups, selected?.id);
  const openGroup = groups.find(
    (group) => group.id === groupControls?.openGroupId,
  );
  const listedGroup = selected ? undefined : openGroup;
  const listedGroupTopicIds = listedGroup?.topics.map((topic) => topic.id);
  const traces = useTraces(listQuery());
  function listQuery(): TopicTraceQuery {
    if (selected) return topicQuery(selected.id);
    if (listedGroupTopicIds)
      return { topicIds: { operator: "any of", values: listedGroupTopicIds } };
    return showUnassigned ? {} : { assigned: true };
  }
  const isWide = useMediaQuery({ query: "(min-width: 1024px)" });
  function selectTopic(topicId: string) {
    if (topicId !== selectedTopicId)
      capture("topics:topic_selected", {
        view: "treemap",
        surface: "tile",
        isUnassigned: topicId === UNASSIGNED_TOPIC_ID,
      });
    setPick(topicId === selectedTopicId ? null : { topicId, openGroupId });
  }
  const horizontal = sideBySide && isWide;
  if (facet.topics.length === 0) {
    return <TopicsEmptyState />;
  }
  return (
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
            controls={groupControls}
            selectedTopicId={selected?.id ?? null}
            onSelectTopic={selectTopic}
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
        <TopicTraceList
          key={selected?.id ?? listedGroup?.id ?? "all"}
          rowHeightKey="topicTracesTreemap"
          projectId={projectId}
          title={selected?.name ?? listedGroup?.name ?? "All traces"}
          description={
            !selected || selected.id === UNASSIGNED_TOPIC_ID
              ? undefined
              : selected.description
          }
          swatchColor={selected?.color ?? listedGroup?.color}
          titleBadge={
            selectedGroup && {
              text: selectedGroup.name,
              color: selectedGroup.badgeColor,
            }
          }
          traces={traces}
          totalCount={
            selected?.count ?? listedGroup?.count ?? facet.counts.total
          }
          shareOf={selected || listedGroup ? total : undefined}
          tracingTopic={treemapTracingTarget(
            facet,
            selected?.id,
            listedGroupTopicIds,
            showUnassigned,
          )}
          topicColors={new Map(topics.map((topic) => [topic.id, topic.color]))}
          labelColors={
            new Map(
              groups
                .filter((group) => group.kind === "label")
                .map((group) => [group.name, group.badgeColor]),
            )
          }
          peekView={peekView}
          tracePanelRef={horizontal ? tracePanelRef : undefined}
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
  groupTopicIds: string[] | undefined,
  showUnassigned: boolean,
): TopicTracingTarget | undefined {
  // A picked unassigned tile has no topic filter, so it gets no link.
  if (selectedId === UNASSIGNED_TOPIC_ID) return undefined;
  const picked = selectedId
    ? pickedTopicFilters(facet.name, selectedId)
    : groupTopicIds && topicsFilters(facet.name, groupTopicIds);
  const filters = topicTracingFilters(picked ?? [], null, facet, [facet], {
    assignedOnly: !showUnassigned,
  });
  return filters ? { facet, filters } : undefined;
}
