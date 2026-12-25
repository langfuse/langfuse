import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  GitFork,
  SquareArrowOutUpRight,
  X,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  scatterSwatchColor,
  treemapSwatchColor,
} from "@/src/features/topics/topic-map-colors";
import { cn } from "@/src/utils/tailwind";
import {
  type ClusteringRun,
  type EvaluatedTopic,
  type ViewMode,
} from "./time-series-fixture";

type TopicsTimeDiffTraceHeaderProps = {
  selected: EvaluatedTopic | null;
  activeRun: ClusteringRun;
  baselineRun: ClusteringRun | null;
  showDiff: boolean;
  viewMode: ViewMode;
  topMovers: readonly EvaluatedTopic[];
  initialGrowthHoverOpen?: boolean;
  onSelectTopicId: (topicId: string) => void;
  onJumpToRunId: (runId: string) => void;
  onClearSelection: () => void;
};

export function TopicsTimeDiffTraceHeader({
  selected,
  activeRun,
  baselineRun,
  showDiff,
  viewMode,
  topMovers,
  initialGrowthHoverOpen = false,
  onSelectTopicId,
  onJumpToRunId,
  onClearSelection,
}: TopicsTimeDiffTraceHeaderProps) {
  const [growthHovered, setGrowthHovered] = useState(false);
  const [growthPinned, setGrowthPinned] = useState(initialGrowthHoverOpen);
  const growthHoverOpen = growthHovered || growthPinned;

  if (!selected) {
    return (
      <section
        aria-label="Topic trace details"
        className="bg-background flex h-full min-h-0 flex-col overflow-hidden"
      >
        <div className="flex shrink-0 flex-col gap-1 border-b px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold">All traces</h3>
            <span className="text-muted-foreground font-mono text-xs">
              {activeRun.shortLabel}
            </span>
          </div>
          <p className="text-muted-foreground text-xs">
            Select a topic from the map or list to inspect its traces. Hover its
            percentage pill in the header to view full run-over-run growth.
          </p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
          <span className="text-muted-foreground text-xs font-bold">
            {showDiff && baselineRun
              ? `Biggest changes vs. ${baselineRun.shortLabel}`
              : `Largest topics on ${activeRun.shortLabel}`}
          </span>
          {topMovers.slice(0, 6).map((entry) => (
            <button
              key={entry.topic.id}
              type="button"
              onClick={() => onSelectTopicId(entry.topic.id)}
              className="hover:bg-muted/60 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left transition-colors"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-xs"
                  style={{
                    backgroundColor:
                      viewMode === "scatter"
                        ? scatterSwatchColor(entry.topic.colorRank)
                        : treemapSwatchColor(entry.topic.colorRank),
                  }}
                />
                <span
                  className="min-w-0 truncate text-xs font-bold"
                  title={entry.topic.name}
                >
                  {entry.topic.name}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {entry.count}
                </span>
                {showDiff && entry.deltaLabel && <StatusBadge entry={entry} />}
              </span>
            </button>
          ))}
        </div>
      </section>
    );
  }

  const swatchColor =
    viewMode === "scatter"
      ? scatterSwatchColor(selected.topic.colorRank)
      : treemapSwatchColor(selected.topic.colorRank);

  const maxSpark = Math.max(
    1,
    ...selected.sparkline.map((point) => point.count),
  );

  return (
    <section
      aria-label="Topic trace details"
      className="bg-background flex h-full min-h-0 flex-col overflow-hidden"
    >
      {/* Compact TopicTraceList header with ONLY the hoverable percentage badge */}
      <div className="flex shrink-0 flex-col gap-1.5 border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className="size-3 shrink-0 rounded-xs"
              style={{ backgroundColor: swatchColor }}
            />
            <h3
              className="min-w-0 truncate text-base font-bold"
              title={selected.topic.name}
            >
              {selected.topic.name}
            </h3>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              text="Open in Tracing"
              variant="ghost"
              size="sm"
              icon={SquareArrowOutUpRight}
              onClick={() => {}}
            />
            <IconButton
              icon={X}
              label="Clear selection"
              variant="ghost"
              size="sm"
              onClick={onClearSelection}
            />
          </div>
        </div>

        {/* Metadata line: count + hoverable percentage pill (reveals full growth sparkline card on hover) */}
        <div className="relative flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground font-mono text-xs tabular-nums">
            {selected.count.toLocaleString()} traces ·{" "}
            {Math.round(selected.share * 100)}%
          </span>

          {showDiff && baselineRun && selected.deltaLabel && (
            <div
              className="inline-flex"
              onMouseEnter={() => setGrowthHovered(true)}
              onMouseLeave={() => setGrowthHovered(false)}
            >
              <button
                type="button"
                aria-expanded={growthHoverOpen}
                aria-label={`Growth details: ${selected.deltaLabel} since ${baselineRun.shortLabel}`}
                onClick={() => setGrowthPinned((prev) => !prev)}
                className="inline-flex cursor-pointer items-center rounded-sm focus-visible:outline-2"
              >
                <StatusBadge entry={selected} interactive />
              </button>

              {growthHoverOpen && (
                <div className="absolute top-full left-0 z-40 pt-1.5">
                  <div
                    role="dialog"
                    aria-label="Topic growth details"
                    className="bg-background flex w-[344px] flex-col gap-2.5 rounded-md border p-3 shadow-lg"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge entry={selected} />
                      <span className="font-mono text-xs font-bold tabular-nums">
                        {selected.count.toLocaleString()} traces
                      </span>
                      <span className="text-muted-foreground font-mono text-xs tabular-nums">
                        ({Math.round(selected.share * 100)}% share)
                      </span>
                    </div>

                    {selected.baselineCount !== null && (
                      <div className="text-muted-foreground font-mono text-xs tabular-nums">
                        {selected.baselineCount.toLocaleString()} on{" "}
                        {baselineRun.shortLabel}
                        {selected.deltaCount !== null
                          ? ` (${selected.deltaCount >= 0 ? "+" : ""}${selected.deltaCount})`
                          : ""}
                      </div>
                    )}

                    {selected.splitFromName && (
                      <div className="text-muted-foreground flex items-center gap-1 text-xs">
                        <GitFork size="sm" aria-hidden />
                        Split from{" "}
                        <span className="text-foreground font-bold">
                          {selected.splitFromName}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-col gap-1 border-t pt-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">
                          Volume across runs (click a bar to jump)
                        </span>
                        <span className="text-muted-foreground font-mono text-xs">
                          {activeRun.shortLabel}
                        </span>
                      </div>
                      <div className="flex h-12 items-end gap-1 pt-1">
                        {selected.sparkline.map((bar) => {
                          const isActiveBar = bar.runId === activeRun.id;
                          const isBaseBar = baselineRun.id === bar.runId;
                          const heightPct =
                            bar.count === 0
                              ? 8
                              : Math.max(
                                  18,
                                  Math.round((bar.count / maxSpark) * 100),
                                );
                          return (
                            <button
                              key={bar.runId}
                              type="button"
                              title={`${bar.shortLabel}: ${bar.count} traces`}
                              aria-label={`Jump to ${bar.shortLabel}, ${bar.count} traces`}
                              onClick={() => onJumpToRunId(bar.runId)}
                              className="group flex h-full flex-1 flex-col items-center justify-end"
                            >
                              <span
                                style={{
                                  height: `${heightPct}%`,
                                  backgroundColor: isActiveBar
                                    ? swatchColor
                                    : undefined,
                                }}
                                className={cn(
                                  "w-full rounded-xs transition-opacity",
                                  getSparkBarClass({
                                    isActiveBar,
                                    isBaseBar,
                                    isZero: bar.count === 0,
                                  }),
                                )}
                              />
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-muted-foreground flex justify-between font-mono text-xs">
                        <span>{selected.sparkline[0]?.shortLabel}</span>
                        <span>
                          {
                            selected.sparkline[selected.sparkline.length - 1]
                              ?.shortLabel
                          }
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <p className="text-muted-foreground line-clamp-2 text-xs">
          {selected.topic.description}
        </p>
      </div>

      {/* Representative traces table matching TopicTraceList */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="bg-muted/30 text-muted-foreground grid grid-cols-[96px_1fr] border-b px-4 py-1.5 text-xs font-bold">
          <span>Trace ID</span>
          <span>Summary</span>
        </div>
        <div className="divide-y">
          {selected.topic.traces.map((trace) => (
            <div
              key={trace.traceId}
              className="hover:bg-muted/30 grid grid-cols-[96px_1fr] gap-2 px-4 py-2.5 text-xs"
            >
              <div className="flex flex-col gap-0.5 font-mono">
                <span className="text-link truncate" title={trace.traceId}>
                  {trace.traceId}
                </span>
                <span className="text-muted-foreground text-xs">
                  {trace.timestamp}
                </span>
              </div>
              <p className="text-foreground leading-relaxed">{trace.summary}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function StatusBadge({
  entry,
  interactive = false,
}: {
  entry: EvaluatedTopic;
  interactive?: boolean;
}) {
  if (entry.status === "new") {
    return (
      <Badge color="info" size="sm" text="New" interactive={interactive} />
    );
  }
  if (entry.status === "split") {
    return (
      <Badge
        color="violet"
        size="sm"
        leadingIcon={GitFork}
        text="Split"
        interactive={interactive}
      />
    );
  }
  if (entry.status === "growing" && entry.deltaLabel) {
    return (
      <Badge
        color="warning"
        size="sm"
        leadingIcon={ArrowUpRight}
        text={entry.deltaLabel}
        interactive={interactive}
      />
    );
  }
  if (entry.status === "shrinking" && entry.deltaLabel) {
    return (
      <Badge
        color="success"
        size="sm"
        leadingIcon={ArrowDownRight}
        text={entry.deltaLabel}
        interactive={interactive}
      />
    );
  }
  return (
    <Badge
      color="filled"
      size="sm"
      text={entry.deltaLabel ?? "0%"}
      interactive={interactive}
    />
  );
}

function getSparkBarClass({
  isActiveBar,
  isBaseBar,
  isZero,
}: {
  isActiveBar: boolean;
  isBaseBar: boolean;
  isZero: boolean;
}): string {
  if (isActiveBar) return "ring-foreground ring-1";
  if (isBaseBar) return "bg-foreground/50";
  if (isZero) return "bg-border/60";
  return "bg-muted-foreground/35 group-hover:bg-muted-foreground/65";
}
