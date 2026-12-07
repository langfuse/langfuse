import { useMemo, useState } from "react";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import {
  type Facet,
  type TopicTraceQuery,
  type UseTopicTraces,
} from "../facet-topics";
import {
  prepareTopicDisplay,
  UNASSIGNED_TOPIC_ID,
} from "../prepare-topic-display";
import { scatterSwatchColor } from "../topic-map-colors";
import { TopicTraceList } from "../TopicTraceList";
import { TopicsSplit } from "../TopicsSplit";
import { TopicMapExplorer } from "../scatter/TopicMapExplorer";
import { type MapData, type MapTopic } from "../scatter/prepare-topic-map";
import { TopicDiffHeaderBadge } from "./TopicDiffHeaderBadge";
import { TopicDiffRows } from "./TopicDiffRows";
import {
  orderByDiff,
  topicDiffLabel,
  type TopicResultsDiff,
} from "./topic-run-diff";

type TopicsScatterDiffViewProps = {
  projectId: string;
  /** The facet as the active run saw it. */
  facet: Facet;
  mapData: MapData;
  peekView: DataTablePeekViewProps;
  useTraces: UseTopicTraces;
  diff?: TopicResultsDiff;
};

/** The scatter with change notes on its clusters, above topic rows with their volume across runs. */
export function TopicsScatterDiffView({
  projectId,
  facet,
  mapData,
  peekView,
  useTraces,
  diff,
}: TopicsScatterDiffViewProps) {
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const { topics: display, total } = prepareTopicDisplay(facet, "treemap");
  // Scatter colors by rank, as on the live scatter; Unassigned stays grey.
  const colored = display.map((topic, rank) =>
    topic.id === UNASSIGNED_TOPIC_ID
      ? topic
      : { ...topic, color: scatterSwatchColor(rank) },
  );
  const topics = diff ? orderByDiff(colored, diff.topics, diff.sort) : colored;
  const selected = topics.find((topic) => topic.id === selectedTopicId);
  const traces = useTraces(selected ? topicQuery(selected.id) : {});
  // A stable topic list keeps the map's camera and hover across re-renders.
  const mapTopicsKey = JSON.stringify(
    colored
      .filter((topic) => topic.id !== UNASSIGNED_TOPIC_ID)
      .map(({ id, name, description, color }) => ({
        id,
        name,
        description,
        color,
      })),
  );
  const mapTopics = useMemo(
    () => JSON.parse(mapTopicsKey) as MapTopic[],
    [mapTopicsKey],
  );
  const topicNotes = useMemo(
    () =>
      diff &&
      new Map(
        [...diff.topics.values()]
          .filter((entry) => entry.status !== "steady")
          .map((entry) => [entry.topicId, topicDiffLabel(entry)]),
      ),
    [diff],
  );
  const matching = diff?.matching ?? null;
  // Keyed by the matching topics, so the map only re-dims when they change.
  const matchingKey = matching ? [...matching].join("\n") : null;
  const matchingTraceIds = useMemo(() => {
    if (matchingKey === null) return undefined;
    const topicIds = new Set(matchingKey.split("\n"));
    return new Set(
      mapData.points
        .filter((point) => point.topicId && topicIds.has(point.topicId))
        .map((point) => point.traceId),
    );
  }, [matchingKey, mapData]);
  function selectTopic(topicId: string | null) {
    setSelectedTopicId(topicId === selectedTopicId ? null : topicId);
  }
  const selectedDiff = selected && diff?.topics.get(selected.id);
  return (
    <TopicsSplit
      id="topics-scatter-diff-split"
      orientation="horizontal"
      defaultTopicsSize="55%"
      topics={
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col">
            <TopicMapExplorer
              data={mapData}
              topics={mapTopics}
              selectedTopic={null}
              pickedTopic={selected?.id ?? null}
              onSelectTopic={selectTopic}
              onSelectTrace={() => undefined}
              selectedTraceId={null}
              matchingTraceIds={matchingTraceIds}
              topicNotes={topicNotes}
              fillContainer
            />
          </div>
          <div className="flex max-h-56 min-h-0 flex-col border-t">
            <TopicDiffRows
              topics={topics}
              diffs={diff?.topics ?? new Map()}
              matching={matching}
              activeRunId={diff?.activeRunId ?? ""}
              baselineRunId={diff?.baselineRun.id ?? ""}
              selectedTopicId={selected?.id ?? null}
              onSelectTopic={selectTopic}
            />
          </div>
        </div>
      }
      traces={
        <TopicTraceList
          key={selected?.id ?? "all"}
          projectId={projectId}
          title={selected ? selected.name : "All traces"}
          description={
            selected && selected.id !== UNASSIGNED_TOPIC_ID
              ? selected.description
              : undefined
          }
          swatchColor={selected?.color}
          traces={traces}
          totalCount={selected ? selected.count : facet.counts.total}
          topicColors={new Map(topics.map((topic) => [topic.id, topic.color]))}
          peekView={peekView}
          divider="none"
          headerBadge={
            selected && diff && selectedDiff ? (
              <TopicDiffHeaderBadge
                diff={selectedDiff}
                share={total > 0 ? selected.count / total : 0}
                baselineRun={diff.baselineRun}
                activeRunId={diff.activeRunId}
                color={selected.color}
                onSelectRun={diff.onSelectRun}
              />
            ) : undefined
          }
        />
      }
    />
  );
}

function topicQuery(topicId: string): TopicTraceQuery {
  if (topicId === UNASSIGNED_TOPIC_ID) return { assigned: false };
  return { topicIds: { operator: "any of", values: [topicId] } };
}
