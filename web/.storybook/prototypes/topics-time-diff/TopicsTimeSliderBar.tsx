import { ChevronLeft, ChevronRight, Clock, Pause, Play } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { cn } from "@/src/utils/tailwind";
import { type ClusteringRun } from "./time-series-fixture";

type TopicsTimeSliderBarProps = {
  runs: readonly ClusteringRun[];
  activeRunIndex: number;
  baselineRunId: string | null;
  includeOnlineRuns: boolean;
  isPlaying: boolean;
  clusterCount: number;
  totalTraces: number;
  onSelectRunIndex: (index: number) => void;
  onToggleIncludeOnline: (checked: boolean) => void;
  onTogglePlay: () => void;
};

export function TopicsTimeSliderBar({
  runs,
  activeRunIndex,
  baselineRunId,
  includeOnlineRuns,
  isPlaying,
  clusterCount,
  totalTraces,
  onSelectRunIndex,
  onToggleIncludeOnline,
  onTogglePlay,
}: TopicsTimeSliderBarProps) {
  const activeRun = runs[activeRunIndex] ?? runs[runs.length - 1]!;
  const maxIndex = Math.max(0, runs.length - 1);

  return (
    <section
      aria-label="Time travel clustering runs"
      className="bg-muted/25 flex shrink-0 flex-col gap-2 border-t px-4 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold">
            <Clock size="sm" aria-hidden />
            Time travel
          </span>
          <div className="bg-background flex items-center gap-0.5 rounded-md border p-0.5">
            <IconButton
              icon={ChevronLeft}
              label="Previous clustering run"
              variant="ghost"
              size="sm"
              disabled={activeRunIndex <= 0}
              onClick={() => onSelectRunIndex(Math.max(0, activeRunIndex - 1))}
            />
            <IconButton
              icon={isPlaying ? Pause : Play}
              label={isPlaying ? "Pause playback" : "Play across runs"}
              variant="ghost"
              size="sm"
              onClick={onTogglePlay}
            />
            <IconButton
              icon={ChevronRight}
              label="Next clustering run"
              variant="ghost"
              size="sm"
              disabled={activeRunIndex >= maxIndex}
              onClick={() =>
                onSelectRunIndex(Math.min(maxIndex, activeRunIndex + 1))
              }
            />
          </div>

          <span className="font-mono text-xs font-bold">
            {activeRun.fullLabel}
          </span>
          <Badge
            color={activeRun.kind === "online" ? "teal" : "outline"}
            size="sm"
            text={activeRun.kind === "online" ? "Online sync" : "Nightly fit"}
          />
          <span className="text-muted-foreground font-mono text-xs tabular-nums">
            {clusterCount} clusters · {totalTraces.toLocaleString()} traces
          </span>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Switch
            size="sm"
            checked={includeOnlineRuns}
            onCheckedChange={onToggleIncludeOnline}
            aria-label="Include online assignment runs"
          />
          <span className="text-muted-foreground">Include online runs</span>
        </label>
      </div>

      {/* Scrubbing track + clickable run ticks */}
      <div className="flex flex-col gap-1">
        <input
          type="range"
          aria-label="Select clustering run"
          min={0}
          max={maxIndex}
          step={1}
          value={activeRunIndex}
          onChange={(event) => onSelectRunIndex(Number(event.target.value))}
          className="accent-foreground h-1.5 w-full cursor-pointer"
        />
        <div className="flex items-center justify-between gap-1">
          {runs.map((run, index) => {
            const isActive = index === activeRunIndex;
            const isBaseline = run.id === baselineRunId;
            return (
              <button
                key={run.id}
                type="button"
                onClick={() => onSelectRunIndex(index)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 font-mono text-xs transition-colors",
                  getTickButtonClass(isActive, isBaseline),
                )}
              >
                {run.shortLabel}
                {isBaseline && !isActive && (
                  <span className="text-muted-foreground font-sans text-xs font-normal">
                    (base)
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function getTickButtonClass(isActive: boolean, isBaseline: boolean): string {
  if (isActive) return "bg-foreground text-background font-bold";
  if (isBaseline) {
    return "border-primary/60 bg-background text-foreground border font-bold";
  }
  return "text-muted-foreground hover:text-foreground";
}
