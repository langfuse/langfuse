import { cn } from "@/src/utils/tailwind";
import { runDateLabel, type TopicRunVolume } from "./topic-run-diff";

type TopicRunVolumeChartProps = {
  volume: readonly TopicRunVolume[];
  activeRunId: string;
  baselineRunId: string;
  /** The topic's color, used for the active run's bar. */
  color: string;
  onSelectRun: (runId: string) => void;
};

/** A topic's traces per run as bars; clicking a bar jumps to that run. */
export function TopicRunVolumeChart({
  volume,
  activeRunId,
  baselineRunId,
  color,
  onSelectRun,
}: TopicRunVolumeChartProps) {
  const max = Math.max(1, ...volume.map((entry) => entry.count));
  const active = volume.find((entry) => entry.run.id === activeRunId);
  const first = volume[0];
  const last = volume.at(-1);
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <div className="text-muted-foreground flex items-center justify-between text-xs">
        <span>Volume across runs</span>
        {active && (
          <span className="font-mono">{runDateLabel(active.run)}</span>
        )}
      </div>
      <div
        role="group"
        aria-label="Volume across runs"
        className="flex h-16 items-end gap-1"
      >
        {volume.map(({ run, count }) => {
          const isActive = run.id === activeRunId;
          const isBaseline = run.id === baselineRunId;
          const label = `${runDateLabel(run)}: ${count.toLocaleString()} traces`;
          return (
            <button
              key={run.id}
              type="button"
              aria-label={label}
              aria-current={isActive ? "true" : undefined}
              title={isBaseline ? `${label} (baseline)` : label}
              onClick={() => onSelectRun(run.id)}
              className="group focus-visible:ring-ring flex h-full min-w-0 flex-1 items-end rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"
            >
              <span
                className={cn(
                  "block w-full rounded-t-sm transition-opacity group-hover:opacity-80",
                  count === 0 && "bg-muted",
                  count > 0 && !isActive && isBaseline && "bg-foreground/40",
                  count > 0 && !isActive && !isBaseline && "bg-foreground/15",
                  isActive && "ring-foreground/60 ring-1",
                )}
                style={{
                  // Empty runs keep a sliver, so every run stays clickable.
                  height:
                    count === 0 ? 3 : `${Math.max(12, (count / max) * 100)}%`,
                  backgroundColor: isActive ? color : undefined,
                }}
              />
            </button>
          );
        })}
      </div>
      {first && last && (
        <div className="text-muted-foreground flex justify-between font-mono text-xs">
          <span>{runDateLabel(first.run)}</span>
          <span>{runDateLabel(last.run)}</span>
        </div>
      )}
    </div>
  );
}
