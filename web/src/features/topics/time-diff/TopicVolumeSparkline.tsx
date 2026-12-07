import { type TopicRunVolume } from "./topic-run-diff";

type TopicVolumeSparklineProps = {
  volume: readonly TopicRunVolume[];
  activeRunId: string;
  baselineRunId: string;
  color: string;
};

const HEIGHT_PX = 16;

/** A row-sized bar per run; the active run is solid, the baseline half-tinted, the rest faint. */
export function TopicVolumeSparkline({
  volume,
  activeRunId,
  baselineRunId,
  color,
}: TopicVolumeSparklineProps) {
  const max = Math.max(1, ...volume.map((entry) => entry.count));
  return (
    <span
      aria-hidden
      className="flex items-end gap-px"
      style={{ height: HEIGHT_PX }}
    >
      {volume.map(({ run, count }) => (
        <span
          key={run.id}
          className="block w-1 rounded-xs"
          style={{
            height: Math.max(2, (count / max) * HEIGHT_PX),
            backgroundColor: color,
            opacity: barOpacity(
              run.id === activeRunId,
              run.id === baselineRunId,
            ),
          }}
        />
      ))}
    </span>
  );
}

function barOpacity(isActive: boolean, isBaseline: boolean) {
  if (isActive) return 1;
  return isBaseline ? 0.6 : 0.25;
}
