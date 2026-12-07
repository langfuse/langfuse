import { TopicsPinnableHoverCard } from "./TopicsPinnableHoverCard";
import { TopicDiffBadge } from "./TopicDiffBadge";
import { TopicRunVolumeChart } from "./TopicRunVolumeChart";
import {
  runDateLabel,
  type TopicDiff,
  topicDiffLabel,
  type TopicRun,
} from "./topic-run-diff";

type TopicDiffHeaderBadgeProps = {
  diff: TopicDiff;
  /** The topic's share of the active run's traces, 0–1. */
  share: number;
  baselineRun: TopicRun;
  activeRunId: string;
  color: string;
  onSelectRun: (runId: string) => void;
};

/** The selected topic's change as one badge; hovering or clicking it shows the detail. */
export function TopicDiffHeaderBadge({
  diff,
  share,
  baselineRun,
  activeRunId,
  color,
  onSelectRun,
}: TopicDiffHeaderBadgeProps) {
  const delta = `${diff.delta > 0 ? "+" : ""}${diff.delta.toLocaleString()}`;
  return (
    <TopicsPinnableHoverCard
      renderContent={(close) => (
        <div className="flex w-72 flex-col gap-3 p-3 text-sm">
          <div className="flex items-center gap-2">
            <TopicDiffBadge diff={diff} size="md" />
            <span className="text-muted-foreground font-mono text-xs">
              {diff.count.toLocaleString()} traces · {Math.round(share * 100)}%
            </span>
          </div>
          <p className="text-muted-foreground">
            {diff.baselineCount > 0
              ? `${diff.baselineCount.toLocaleString()} on ${runDateLabel(baselineRun)} (${delta})`
              : `Not in the ${runDateLabel(baselineRun)} run`}
          </p>
          {diff.splitFrom && (
            <p className="text-muted-foreground">
              Split off from{" "}
              <span className="text-foreground">{diff.splitFrom}</span>
            </p>
          )}
          <TopicRunVolumeChart
            volume={diff.volume}
            activeRunId={activeRunId}
            baselineRunId={baselineRun.id}
            color={color}
            onSelectRun={(runId) => {
              close();
              onSelectRun(runId);
            }}
          />
        </div>
      )}
    >
      {({ getTriggerProps, pinned }) => (
        <button
          type="button"
          aria-label={`Change since ${runDateLabel(baselineRun)}: ${topicDiffLabel(diff)}`}
          aria-pressed={pinned}
          className="focus-visible:ring-ring flex shrink-0 self-center rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"
          {...getTriggerProps()}
        >
          <TopicDiffBadge diff={diff} />
        </button>
      )}
    </TopicsPinnableHoverCard>
  );
}
