import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  GitFork,
  GitMerge,
  Sparkles,
  X,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  scatterSwatchColor,
  treemapSwatchColor,
} from "@/src/features/topics/topic-map-colors";
import {
  BASELINE_META,
  type BaselineKey,
  type DroppedTopic,
  type PrototypeTopic,
  type TopicDeltaMetrics,
  type ViewMode,
  formatHaloAnswerForBaseline,
  formatTopicSummaryForBaseline,
} from "./fixture";

type TopicsChangeInspectorProps = {
  topic: PrototypeTopic | null;
  droppedTopic: DroppedTopic | null;
  delta: TopicDeltaMetrics | null;
  baseline: BaselineKey;
  viewMode: ViewMode;
  showHaloAction: boolean;
  onSelectTopicId: (topicId: string) => void;
  onClose: () => void;
  siblingTopics: readonly PrototypeTopic[];
  topMoverTopics?: readonly PrototypeTopic[];
};

export function TopicsChangeInspector({
  topic,
  droppedTopic,
  delta,
  baseline,
  viewMode,
  showHaloAction,
  onSelectTopicId,
  onClose,
  siblingTopics,
  topMoverTopics,
}: TopicsChangeInspectorProps) {
  const [haloOpenForId, setHaloOpenForId] = useState<string | null>(null);
  const baselineInfo = BASELINE_META[baseline];

  if (!topic && !droppedTopic) {
    return (
      <section
        aria-label="Topic change inspector"
        className="bg-background flex h-full min-h-0 flex-col overflow-hidden"
      >
        <div className="border-b px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">All traces</h3>
            <span className="text-muted-foreground font-mono text-xs">
              {baselineInfo.runWindowLabel}
            </span>
          </div>
          <p className="text-muted-foreground mt-1 text-xs">
            Select any cluster in the map or briefing list to inspect its
            run-over-run delta, continuity lineage, and latest trace summaries.
          </p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
          <span className="text-muted-foreground text-xs font-bold">
            Top movers ({baselineInfo.label})
          </span>
          {(topMoverTopics ?? siblingTopics).slice(0, 5).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTopicId(item.id)}
              className="hover:bg-muted/70 flex flex-col gap-1 rounded-md border px-3 py-2 text-left transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-xs"
                    style={{
                      backgroundColor:
                        viewMode === "scatter"
                          ? scatterSwatchColor(item.colorRank)
                          : treemapSwatchColor(item.colorRank),
                    }}
                  />
                  <span
                    className="min-w-0 truncate text-xs font-bold"
                    title={item.name}
                  >
                    {item.name}
                  </span>
                </span>
                <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                  {item.todayCount} traces
                </span>
              </div>
              <p className="text-muted-foreground line-clamp-2 text-xs">
                {item.summaryLine}
              </p>
            </button>
          ))}
        </div>
      </section>
    );
  }

  if (droppedTopic) {
    const baselineCount =
      baseline === "yesterday"
        ? droppedTopic.yesterdayCount
        : droppedTopic.weekAgoCount;
    return (
      <section
        aria-label="Topic change inspector"
        className="bg-background flex h-full min-h-0 flex-col overflow-hidden"
      >
        <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge color="outline" size="sm" text="Dropped" />
                <span className="text-muted-foreground font-mono text-xs">
                  Last seen {droppedTopic.lastSeenLabel}
                </span>
              </div>
              <h3 className="text-base font-bold">{droppedTopic.name}</h3>
            </div>
            <IconButton
              icon={X}
              label="Close topic inspector"
              variant="ghost"
              size="sm"
              onClick={onClose}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {droppedTopic.description}
          </p>
          <div className="bg-muted/40 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-xs">
            <span className="font-mono tabular-nums">
              0 today · {baselineCount} {baselineInfo.shortLabel}
            </span>
            <span className="text-muted-foreground">{droppedTopic.reason}</span>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
          <span className="text-muted-foreground mb-2 text-xs font-bold">
            Last representative traces ({baselineInfo.shortLabel})
          </span>
          <div className="flex flex-col divide-y rounded-md border">
            {droppedTopic.sampleTraces.map((trace) => (
              <div key={trace.traceId} className="flex flex-col gap-1 p-2.5">
                <div className="flex items-center justify-between gap-2 font-mono text-xs">
                  <span className="text-link">{trace.traceId}</span>
                  <span className="text-muted-foreground">
                    {trace.timestamp} · {(trace.latencyMs / 1000).toFixed(1)}s
                  </span>
                </div>
                <p className="text-foreground text-xs">{trace.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (!topic || !delta) {
    return (
      <section
        aria-label="Topic change inspector"
        className="bg-background flex h-full min-h-0 flex-col"
      />
    );
  }

  const swatchColor =
    viewMode === "scatter"
      ? scatterSwatchColor(topic.colorRank)
      : treemapSwatchColor(topic.colorRank);

  const haloExpanded = haloOpenForId === topic.id;
  const splitSiblings =
    topic.continuity === "split" && (topic.predecessorIds?.length ?? 0) > 0
      ? siblingTopics.filter(
          (candidate) =>
            candidate.id !== topic.id &&
            candidate.predecessorIds?.[0] === topic.predecessorIds?.[0],
        )
      : [];

  return (
    <section
      aria-label="Topic change inspector"
      className="bg-background flex h-full min-h-0 flex-col overflow-hidden"
    >
      <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className="size-3 shrink-0 rounded-xs"
              style={{ backgroundColor: swatchColor }}
            />
            <h3
              className="min-w-0 truncate text-base font-bold"
              title={topic.name}
            >
              {topic.name}
            </h3>
          </div>
          <IconButton
            icon={X}
            label="Clear topic selection"
            variant="ghost"
            size="sm"
            onClick={onClose}
          />
        </div>

        <p className="text-muted-foreground text-xs">{topic.description}</p>

        <div className="bg-muted/40 flex flex-col gap-2 rounded-md border px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <ContinuityBadge
                category={delta.category}
                label={delta.deltaLabel}
              />
              <span className="font-mono text-xs font-bold tabular-nums">
                {topic.todayCount.toLocaleString()} traces
              </span>
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                ({Math.round(delta.todayShare * 100)}% share)
              </span>
            </div>
            <span className="text-muted-foreground font-mono text-xs tabular-nums">
              {delta.baselineCount > 0
                ? `${delta.baselineCount.toLocaleString()} ${baselineInfo.shortLabel}`
                : `0 ${baselineInfo.shortLabel}`}
              {formatSharePpSuffix(delta)}
            </span>
          </div>

          <p className="text-foreground text-xs">
            {formatTopicSummaryForBaseline(topic, delta, baseline)}
          </p>

          {((topic.predecessorNames?.length ?? 0) > 0 ||
            topic.overlapPct !== undefined) && (
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-1.5 text-xs">
              {topic.continuity === "split" && topic.predecessorNames && (
                <span className="inline-flex items-center gap-1">
                  <GitFork size="sm" aria-hidden />
                  Split from{" "}
                  <span className="text-foreground font-bold">
                    {topic.predecessorNames[0]}
                  </span>{" "}
                  (
                  {baseline === "week"
                    ? topic.weekAgoCount
                    : (topic.predecessorTotalCount ??
                      topic.yesterdayCount)}{" "}
                  {baselineInfo.shortLabel})
                </span>
              )}
              {topic.continuity === "merged" && topic.predecessorNames && (
                <span className="inline-flex items-center gap-1">
                  <GitMerge size="sm" aria-hidden />
                  Merged from{" "}
                  <span className="text-foreground font-bold">
                    {topic.predecessorNames.join(" + ")}
                  </span>
                </span>
              )}
              {topic.overlapPct !== undefined && (
                <span className="font-mono tabular-nums">
                  {topic.overlapPct}% anchor overlap
                  {topic.centroidDistance !== undefined
                    ? ` · cos dist ${topic.centroidDistance.toFixed(2)}`
                    : ""}
                </span>
              )}
              {splitSiblings.map((sibling) => (
                <button
                  key={sibling.id}
                  type="button"
                  onClick={() => onSelectTopicId(sibling.id)}
                  className="text-link hover:underline"
                >
                  Inspect sibling: {sibling.name} ({sibling.todayCount})
                </button>
              ))}
            </div>
          )}
        </div>

        {showHaloAction && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Button
                text={
                  haloExpanded
                    ? "Hide Halo diff summary"
                    : "Ask Halo about this change"
                }
                icon={Sparkles}
                variant="outline"
                size="sm"
                aria-pressed={haloExpanded}
                onClick={() => setHaloOpenForId(haloExpanded ? null : topic.id)}
              />
              <span className="text-muted-foreground font-mono text-xs">
                topics.historyDiff
              </span>
            </div>
            {haloExpanded && (
              <div className="border-border bg-muted/30 flex flex-col gap-1.5 rounded-md border p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Sparkles size="sm" aria-hidden />
                  Halo · grounded in map + facet history
                </div>
                <p className="text-foreground text-xs leading-relaxed">
                  {formatHaloAnswerForBaseline(topic, delta, baseline)}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs font-bold">
            Representative traces
          </span>
          <span className="text-muted-foreground font-mono text-xs">
            {topic.sampleTraces.filter((t) => t.isNewSinceYesterday).length} new
            in latest window
          </span>
        </div>
        <div className="flex flex-col divide-y rounded-md border">
          {topic.sampleTraces.map((trace) => (
            <div
              key={trace.traceId}
              className="hover:bg-muted/30 flex flex-col gap-1 p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-mono text-xs">
                  <span className="text-link">{trace.traceId}</span>
                  {trace.isNewSinceYesterday && (
                    <Badge color="info" size="sm" text="New" />
                  )}
                </span>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {trace.timestamp} · {(trace.latencyMs / 1000).toFixed(1)}s
                </span>
              </div>
              <p className="text-foreground text-xs leading-relaxed">
                {trace.summary}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function ContinuityBadge({
  category,
  label,
}: {
  category: TopicDeltaMetrics["category"];
  label: string;
}) {
  if (category === "new") {
    return <Badge color="info" size="sm" text="New" />;
  }
  if (category === "surging") {
    return (
      <Badge
        color="warning"
        size="sm"
        leadingIcon={ArrowUpRight}
        text={label}
      />
    );
  }
  if (category === "split") {
    return (
      <Badge color="violet" size="sm" leadingIcon={GitFork} text="Split" />
    );
  }
  if (category === "merged") {
    return (
      <Badge color="teal" size="sm" leadingIcon={GitMerge} text="Merged" />
    );
  }
  if (category === "cooling") {
    return (
      <Badge
        color="success"
        size="sm"
        leadingIcon={ArrowDownRight}
        text={label}
      />
    );
  }
  return <Badge color="filled" size="sm" text={`Steady ${label}`} />;
}

function formatSharePpSuffix(delta: TopicDeltaMetrics): string {
  if (delta.category === "split" || delta.category === "merged") {
    return "";
  }
  const sign = delta.sharePpDelta >= 0 ? "+" : "";
  return ` · ${sign}${delta.sharePpDelta.toFixed(1)}pp`;
}
