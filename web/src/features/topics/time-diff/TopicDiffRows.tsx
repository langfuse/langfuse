import { cn } from "@/src/utils/tailwind";
import { type TopicDisplay } from "../prepare-topic-display";
import { TopicDiffBadge } from "./TopicDiffBadge";
import { TopicVolumeSparkline } from "./TopicVolumeSparkline";
import { type TopicDiff } from "./topic-run-diff";

type TopicDiffRowsProps = {
  /** Topics in display order, Unassigned included. */
  topics: readonly TopicDisplay[];
  diffs: ReadonlyMap<string, TopicDiff>;
  /** Rows outside this set are dimmed; null while no change filter is on. */
  matching: ReadonlySet<string> | null;
  activeRunId: string;
  baselineRunId: string;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
};

/** One line per topic with its volume across runs, baseline count and change. */
export function TopicDiffRows({
  topics,
  diffs,
  matching,
  activeRunId,
  baselineRunId,
  selectedTopicId,
  onSelectTopic,
}: TopicDiffRowsProps) {
  return (
    <ul
      aria-label="Topics"
      className="scroll-fade-y flex min-h-0 flex-1 flex-col gap-px overflow-y-auto p-2"
    >
      {topics.map((topic) => {
        const diff = diffs.get(topic.id);
        const selected = topic.id === selectedTopicId;
        return (
          <li key={topic.id}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelectTopic(topic.id)}
              className={cn(
                "hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-4 rounded-md px-3 py-1.5 text-left transition-opacity focus-visible:ring-2 focus-visible:outline-hidden",
                selected && "bg-muted",
                matching &&
                  !matching.has(topic.id) &&
                  !selected &&
                  "opacity-40",
              )}
            >
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-sm",
                  selected && "font-bold",
                  !diff && "text-muted-foreground",
                )}
                title={topic.name}
              >
                {topic.name}
              </span>
              <span className="w-24 shrink-0">
                {diff && (
                  <TopicVolumeSparkline
                    volume={diff.volume}
                    activeRunId={activeRunId}
                    baselineRunId={baselineRunId}
                    color={topic.color}
                  />
                )}
              </span>
              <span className="text-muted-foreground w-24 shrink-0 text-right font-mono text-xs">
                {diff
                  ? `${diff.baselineCount.toLocaleString()} → ${diff.count.toLocaleString()}`
                  : topic.count.toLocaleString()}
              </span>
              <span className="flex w-20 shrink-0 justify-end">
                {diff && <TopicDiffBadge diff={diff} />}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
