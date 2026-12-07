import { cn } from "@/src/utils/tailwind";
import { TopicsPinnableHoverCard } from "./TopicsPinnableHoverCard";
import {
  type DisappearedTopic,
  runDateLabel,
  type TopicRun,
} from "./topic-run-diff";

type TopicsDisappearedPopoverProps = {
  disappeared: readonly DisappearedTopic[];
  baselineRun: TopicRun;
  activeRun: TopicRun;
  /** Jumps the timeline to the topic's last run with traces. */
  onSelectRun: (runId: string) => void;
};

/** Topics the baseline had and the active run lost, with when each one went. */
export function TopicsDisappearedPopover({
  disappeared,
  baselineRun,
  activeRun,
  onSelectRun,
}: TopicsDisappearedPopoverProps) {
  return (
    <TopicsPinnableHoverCard
      renderContent={(close) => (
        <div className="flex w-80 flex-col gap-1 p-2 text-sm">
          <p className="text-muted-foreground px-2 py-1 text-xs">
            In the {runDateLabel(baselineRun)} run, gone by{" "}
            {runDateLabel(activeRun)}
          </p>
          {disappeared.length > 0 ? (
            <ul aria-label="Disappeared topics" className="flex flex-col">
              {disappeared.map((topic) => (
                <li key={topic.topicId}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      onSelectRun(topic.lastSeen.id);
                    }}
                    className="hover:bg-muted focus-visible:ring-ring flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:outline-hidden"
                  >
                    <span className="flex w-full items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate" title={topic.name}>
                        {topic.name}
                      </span>
                      <span className="text-muted-foreground shrink-0 font-mono text-xs">
                        {topic.baselineCount.toLocaleString()} → 0
                      </span>
                    </span>
                    <span className="text-muted-foreground text-xs">
                      Gone on {runDateLabel(topic.disappearedAt)} · last seen{" "}
                      {runDateLabel(topic.lastSeen)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground px-2 py-1">
              No topic disappeared.
            </p>
          )}
        </div>
      )}
    >
      {({ getTriggerProps, pinned }) => (
        <button
          type="button"
          aria-pressed={pinned}
          className={cn(
            "text-muted-foreground hover:text-foreground focus-visible:ring-ring flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden",
            pinned && "bg-muted text-foreground",
          )}
          {...getTriggerProps()}
        >
          Disappeared
          <span className="font-mono text-xs">{disappeared.length}</span>
        </button>
      )}
    </TopicsPinnableHoverCard>
  );
}
