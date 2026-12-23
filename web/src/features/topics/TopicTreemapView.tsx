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
import { TopicGroupTopicsTable } from "./TopicGroupTopicsTable";
import { topicCountLabel } from "./TopicGroupRail";
import {
  prepareTopicGroups,
  topicGroup,
  type TopicGroupControls,
} from "./topic-groups";
import { TopicTraceList } from "./TopicTraceList";
import { TopicsSplit } from "./TopicsSplit";
import { facetLabelColors } from "./topic-status-badges";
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
  // A picked tile lists its traces; picking it again clears it.
  const selected = topics.find((topic) => topic.id === selectedTopicId);
  const selectedGroup = topicGroup(groups, selected?.id);
  // Unassigned belongs to no group, so picking it shows none selected.
  const openGroup =
    selected?.id === UNASSIGNED_TOPIC_ID
      ? undefined
      : groups.find((group) => group.id === openGroupId);
  // No tile picked, a grouped map lists topics: the selected group's, or every group's.
  const listsTopics = groups.length > 0 && !selected;
  const listedTopics =
    openGroup?.topics ?? groups.flatMap((group) => group.topics);
  const traces = useTraces(listQuery());
  function listQuery(): TopicTraceQuery | null {
    if (selected) return topicQuery(selected.id);
    if (listsTopics) return null;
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
  function selectGroup(groupId: string | null) {
    setPick(null);
    groupControls?.openGroup(groupId === openGroup?.id ? null : groupId);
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
            controls={{
              ...groupControls,
              openGroupId: openGroup?.id ?? null,
              openGroup: selectGroup,
            }}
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
        listsTopics ? (
          <section
            aria-label="Topics"
            ref={horizontal ? tracePanelRef : undefined}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <h3 className="flex min-w-0 shrink-0 items-baseline gap-2 px-4 pt-4 pb-2">
              <span
                className="min-w-0 truncate text-lg font-bold"
                title={openGroup?.name}
              >
                {openGroup?.name ?? "All topics"}
              </span>
              <span className="text-muted-foreground relative -top-px shrink-0 font-mono text-xs whitespace-nowrap">
                {topicCountLabel(listedTopics.length)}
                <MetaDot />
                {listedTopics
                  .reduce((sum, topic) => sum + topic.count, 0)
                  .toLocaleString()}{" "}
                traces
              </span>
            </h3>
            <TopicGroupTopicsTable
              label={openGroup ? `Topics in ${openGroup.name}` : "All topics"}
              topics={listedTopics}
              groupOf={(topicId) => topicGroup(groups, topicId)}
              showGroup={!openGroup}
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
            titleBadge={
              selectedGroup && {
                text: selectedGroup.name,
                color: selectedGroup.badgeColor,
              }
            }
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
