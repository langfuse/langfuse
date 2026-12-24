import { ChevronLeft, ChevronRight } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { cn } from "@/src/utils/tailwind";

type TopicTraceBannerProps = {
  topicName: string;
  /** Fills the strip; without it the strip is grey. */
  topicColor?: string;
  groupName?: string;
  /** Traces in the topic. */
  total: number;
  /** Position of the open trace among the loaded ones, from 0. */
  index: number;
  /** Traces loaded so far. */
  loaded: number;
  /** More traces can load, so the last loaded one still has a next: it loads them. */
  hasMore: boolean;
  isLoadingMore: boolean;
  onStep: (index: number) => void;
};

/** Over a topic's trace: its group and topic, the trace's position, and previous / next. */
export function TopicTraceBanner({
  topicName,
  topicColor,
  groupName,
  total,
  index,
  loaded,
  hasMore,
  isLoadingMore,
  onStep,
}: TopicTraceBannerProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2 border-b py-2 pr-3 pl-4",
        !topicColor && "bg-muted",
      )}
      style={topicColor ? { backgroundColor: topicColor } : undefined}
    >
      {groupName && (
        <>
          <span
            className="text-foreground/70 max-w-[40%] min-w-0 shrink truncate text-sm"
            title={groupName}
          >
            {groupName}
          </span>
          <span aria-hidden className="text-foreground/40 text-sm">
            /
          </span>
        </>
      )}
      <span
        className="min-w-0 flex-1 truncate text-sm font-bold"
        title={topicName}
      >
        {topicName}
      </span>
      <span className="text-foreground/70 shrink-0 font-mono text-xs tabular-nums">
        {index + 1} of {total.toLocaleString()} traces
      </span>
      <span className="flex shrink-0 items-center">
        <IconButton
          icon={ChevronLeft}
          label="Previous trace"
          size="sm"
          disabled={index <= 0}
          onClick={() => onStep(index - 1)}
        />
        <IconButton
          icon={ChevronRight}
          label="Next trace"
          size="sm"
          disabled={index >= loaded - 1 && (!hasMore || isLoadingMore)}
          onClick={() => onStep(index + 1)}
        />
      </span>
    </div>
  );
}
