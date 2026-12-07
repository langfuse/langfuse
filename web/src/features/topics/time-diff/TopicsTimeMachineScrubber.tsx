import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { cn } from "@/src/utils/tailwind";
import { runDateLabel, type TopicRun } from "./topic-run-diff";

type TopicsTimeMachineScrubberProps = {
  /** The runs to step through, oldest first. */
  runs: readonly TopicRun[];
  /** One of `runs`. */
  activeRun: TopicRun;
  onActiveRunChange: (runId: string) => void;
  onExit: () => void;
  /** `inline` fits the diff bar's row; `docked` sits below the map with every run labelled. */
  placement: "inline" | "docked";
};

const PLAY_STEP_MS = 1200;

export function TopicsTimeMachineScrubber({
  runs,
  activeRun,
  onActiveRunChange,
  onExit,
  placement,
}: TopicsTimeMachineScrubberProps) {
  const [playing, setPlaying] = useState(false);
  const activeIndex = Math.max(
    0,
    runs.findIndex((run) => run.id === activeRun.id),
  );
  const isLatest = activeIndex === runs.length - 1;
  // Playback is a timer: each tick shows the next run, and the last run stops it.
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      const next = runs[activeIndex + 1];
      if (next) onActiveRunChange(next.id);
      if (activeIndex + 2 >= runs.length) setPlaying(false);
    }, PLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, activeIndex, runs, onActiveRunChange]);
  function step(offset: number) {
    const next = runs[activeIndex + offset];
    if (!next) return;
    setPlaying(false);
    onActiveRunChange(next.id);
  }
  function togglePlay() {
    if (playing) return setPlaying(false);
    // From the latest run, playback starts over at the oldest.
    if (isLatest && runs.length > 1) onActiveRunChange(runs[0].id);
    setPlaying(true);
  }
  return (
    <div
      role="group"
      aria-label="Time machine"
      className={cn(
        "flex min-w-0 flex-1 items-center gap-3",
        placement === "docked" && "border-t px-4 py-2",
      )}
    >
      <div className="flex shrink-0 items-center gap-0.5">
        <IconButton
          icon={ChevronLeft}
          label="Previous run"
          variant="ghost"
          size="sm"
          disabled={activeIndex === 0}
          onClick={() => step(-1)}
        />
        <IconButton
          icon={playing ? Pause : Play}
          label={playing ? "Pause" : "Play"}
          variant="ghost"
          size="sm"
          onClick={togglePlay}
        />
        <IconButton
          icon={ChevronRight}
          label="Next run"
          variant="ghost"
          size="sm"
          disabled={isLatest}
          onClick={() => step(1)}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <input
          type="range"
          aria-label="Clustering run"
          aria-valuetext={runDateLabel(activeRun)}
          min={0}
          max={Math.max(0, runs.length - 1)}
          step={1}
          value={activeIndex}
          onChange={(event) => {
            const next = runs[Number(event.target.value)];
            setPlaying(false);
            if (next) onActiveRunChange(next.id);
          }}
          className="accent-primary w-full min-w-24"
        />
        {placement === "docked" && (
          <div
            aria-hidden
            className="text-muted-foreground flex justify-between text-xs"
          >
            {runs.map((run) => (
              <span
                key={run.id}
                className={cn(
                  run.id === activeRun.id && "text-foreground font-bold",
                )}
              >
                {runDateLabel(run)}
              </span>
            ))}
          </div>
        )}
      </div>
      <span
        className="flex shrink-0 items-center gap-1.5 text-sm"
        aria-live="polite"
      >
        <span className="font-mono text-xs">{runDateLabel(activeRun)}</span>
        {activeRun.kind === "online" && (
          <Badge text="Online" size="sm" color="filled" />
        )}
        {isLatest ? (
          <Badge text="Latest" size="sm" color="filled" />
        ) : (
          <Badge text="Past map" size="sm" color="warning" />
        )}
      </span>
      <Button
        text="Back to compare"
        icon={ArrowLeft}
        variant="ghost"
        size="sm"
        onClick={() => {
          setPlaying(false);
          onExit();
        }}
      />
    </div>
  );
}
