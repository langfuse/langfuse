import { useState } from "react";
import { Info, LocateFixed, Minus, Plus } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { scatterSwatchColor } from "@/src/features/topics/topic-map-colors";
import { cn } from "@/src/utils/tailwind";
import {
  type BaselineKey,
  type ChangeFilter,
  type PrototypeFacet,
  type TopicDeltaMetrics,
  type UxVersion,
  generateScatterDots,
  getFacetTotals,
  getPredecessorGhosts,
  getTopicDelta,
  isChangedCategory,
} from "./fixture";

type TopicsWhatsNewScatterProps = {
  version: UxVersion;
  facet: PrototypeFacet;
  baseline: BaselineKey;
  showUnassigned: boolean;
  highlightChanges: boolean;
  activeFilter: ChangeFilter;
  selectedTopicId: string | null;
  selectedDroppedId: string | null;
  spotlightTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onSelectDropped: (droppedId: string) => void;
  onHoverTopic: (topicId: string | null) => void;
};

type SnapshotMode = "yesterday" | "diff" | "today";

const STAGE_WIDTH = 1000;
const STAGE_HEIGHT = 640;

function toStageX(x: number): number {
  return STAGE_WIDTH / 2 + x * 6.2;
}

function toStageY(y: number): number {
  return STAGE_HEIGHT / 2 + 26 - y * 5.4;
}

function toStageRx(rx: number): number {
  return rx * 7.2;
}

function toStageRy(ry: number): number {
  return ry * 6.6;
}

export function TopicsWhatsNewScatter({
  version,
  facet,
  baseline,
  showUnassigned,
  highlightChanges,
  activeFilter,
  selectedTopicId,
  selectedDroppedId,
  spotlightTopicId,
  onSelectTopic,
  onSelectDropped,
  onHoverTopic,
}: TopicsWhatsNewScatterProps) {
  const [zoom, setZoom] = useState(1);
  const [snapshotMode, setSnapshotMode] = useState<SnapshotMode>("diff");

  const { todayTotal, baselineTotal } = getFacetTotals(
    facet,
    baseline,
    showUnassigned,
  );
  const dots = generateScatterDots(facet, showUnassigned);
  const predecessorGhosts = getPredecessorGhosts(facet, baseline);

  const deltaByTopicId = new Map<string, TopicDeltaMetrics>();
  for (const topic of facet.topics) {
    deltaByTopicId.set(
      topic.id,
      getTopicDelta(topic, baseline, todayTotal, baselineTotal),
    );
  }

  const diffLensOn =
    (version === "v1-diff-overlay" && highlightChanges) ||
    (version === "v3-structural-diff" && snapshotMode === "diff") ||
    (version === "v4-recommended" &&
      (highlightChanges || activeFilter !== "all"));

  const isYesterdayOnly =
    version === "v3-structural-diff" && snapshotMode === "yesterday";

  const focusTopicId = spotlightTopicId ?? selectedTopicId;

  const showGhostsAndVectors =
    version === "v3-structural-diff"
      ? snapshotMode === "diff" || snapshotMode === "yesterday"
      : diffLensOn || focusTopicId !== null;

  const viewWidth = STAGE_WIDTH / zoom;
  const viewHeight = STAGE_HEIGHT / zoom;
  const viewX = (STAGE_WIDTH - viewWidth) / 2;
  const viewY = (STAGE_HEIGHT - viewHeight) / 2;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
      <div className="bg-muted/10 relative min-h-0 flex-1 overflow-hidden rounded-lg border">
        {version === "v3-structural-diff" && (
          <div className="bg-background/90 absolute top-3 left-3 z-1 flex items-center gap-2 rounded-md border px-2 py-1 shadow-xs backdrop-blur-xs">
            <Tabs
              value={snapshotMode}
              onValueChange={(value) => setSnapshotMode(value as SnapshotMode)}
            >
              <Tabs.List variant="inset" size="sm">
                <Tabs.Trigger
                  value="yesterday"
                  label={baseline === "yesterday" ? "Yesterday" : "7d ago"}
                />
                <Tabs.Trigger value="diff" label="Diff overlay" />
                <Tabs.Trigger value="today" label="Today" />
              </Tabs.List>
            </Tabs>
          </div>
        )}

        <div className="bg-background/90 absolute top-3 right-3 z-1 flex items-center gap-0.5 rounded-md border p-0.5 shadow-xs">
          <IconButton
            icon={LocateFixed}
            label="Reset zoom"
            variant="ghost"
            size="sm"
            onClick={() => setZoom(1)}
          />
          <IconButton
            icon={Minus}
            label="Zoom out"
            variant="ghost"
            size="sm"
            onClick={() =>
              setZoom((z) => Math.max(0.85, Number((z - 0.15).toFixed(2))))
            }
          />
          <IconButton
            icon={Plus}
            label="Zoom in"
            variant="ghost"
            size="sm"
            onClick={() =>
              setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))
            }
          />
        </div>

        <svg
          role="img"
          aria-label="Topic scatter map"
          viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`}
          className="h-full w-full select-none"
        >
          <defs>
            <marker
              id="topics-lineage-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path
                d="M 1 1 L 9 5 L 1 9 z"
                fill="var(--color-muted-foreground)"
              />
            </marker>
          </defs>

          {/* Subtle graph grid */}
          {[200, 400, 600, 800].map((gx) => (
            <line
              key={`gx-${gx}`}
              x1={gx}
              y1={0}
              x2={gx}
              y2={STAGE_HEIGHT}
              stroke="var(--color-border)"
              strokeOpacity="0.45"
              strokeDasharray="3 6"
            />
          ))}
          {[150, 300, 450].map((gy) => (
            <line
              key={`gy-${gy}`}
              x1={0}
              y1={gy}
              x2={STAGE_WIDTH}
              y2={gy}
              stroke="var(--color-border)"
              strokeOpacity="0.45"
              strokeDasharray="3 6"
            />
          ))}

          {/* Yesterday ghost outlines + split/merge vectors */}
          {showGhostsAndVectors &&
            predecessorGhosts.map((ghost) => {
              const ghostRelevant =
                version === "v3-structural-diff" ||
                activeFilter === "split" ||
                activeFilter === "merged" ||
                (focusTopicId !== null &&
                  ghost.childIds.includes(focusTopicId));

              if (!ghostRelevant) return null;

              const gx = toStageX(ghost.center.x);
              const gy = toStageY(ghost.center.y);
              const grx = toStageRx(ghost.spread.rx);
              const gry = toStageRy(ghost.spread.ry);

              return (
                <g key={`ghost-${ghost.id}`}>
                  <ellipse
                    cx={gx}
                    cy={gy}
                    rx={grx}
                    ry={gry}
                    fill="var(--color-muted)"
                    fillOpacity={isYesterdayOnly ? 0.45 : 0.25}
                    stroke="var(--color-muted-foreground)"
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={gx}
                    y={gy - gry - 6}
                    textAnchor="middle"
                    fill="var(--color-muted-foreground)"
                    fontSize="11"
                  >
                    {baseline === "yesterday" ? "Yesterday" : "7d ago"}:{" "}
                    {ghost.name} ({ghost.count})
                  </text>
                  {!isYesterdayOnly &&
                    ghost.childIds.map((childId) => {
                      const child = facet.topics.find((t) => t.id === childId);
                      if (!child) return null;
                      const cx = toStageX(child.center.x);
                      const cy = toStageY(child.center.y);
                      return (
                        <line
                          key={`vec-${ghost.id}-${childId}`}
                          x1={gx}
                          y1={gy}
                          x2={cx}
                          y2={cy}
                          stroke="var(--color-muted-foreground)"
                          strokeWidth="1.6"
                          strokeDasharray="4 3"
                          markerEnd="url(#topics-lineage-arrow)"
                        />
                      );
                    })}
                </g>
              );
            })}

          {/* Dropped ghost clusters */}
          {(version === "v3-structural-diff" ||
            activeFilter === "dropped" ||
            selectedDroppedId !== null ||
            (version === "v4-recommended" && highlightChanges)) &&
            facet.dropped.map((dropped) => {
              const dx = toStageX(dropped.yesterdayCenter.x);
              const dy = toStageY(dropped.yesterdayCenter.y);
              const drx = toStageRx(dropped.yesterdaySpread.rx);
              const dry = toStageRy(dropped.yesterdaySpread.ry);
              const isSelected = selectedDroppedId === dropped.id;
              return (
                <g
                  key={`dropped-${dropped.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Dropped topic ${dropped.name}`}
                  className="cursor-pointer"
                  onClick={() => onSelectDropped(dropped.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectDropped(dropped.id);
                    }
                  }}
                >
                  <ellipse
                    cx={dx}
                    cy={dy}
                    rx={drx}
                    ry={dry}
                    fill="var(--color-muted)"
                    fillOpacity={isSelected ? 0.55 : 0.25}
                    stroke={
                      isSelected
                        ? "var(--color-foreground)"
                        : "var(--color-muted-foreground)"
                    }
                    strokeWidth={isSelected ? 2 : 1.4}
                    strokeDasharray="4 4"
                  />
                  <text
                    x={dx}
                    y={dy + 4}
                    textAnchor="middle"
                    fill="var(--color-muted-foreground)"
                    fontSize="11"
                    textDecoration="line-through"
                  >
                    {dropped.name}
                  </text>
                  <text
                    x={dx}
                    y={dy + 18}
                    textAnchor="middle"
                    fill="var(--color-muted-foreground)"
                    fontSize="10"
                  >
                    {baseline === "yesterday"
                      ? dropped.yesterdayCount
                      : dropped.weekAgoCount}{" "}
                    → 0
                  </text>
                </g>
              );
            })}

          {/* Today topic soft halos */}
          {!isYesterdayOnly &&
            facet.topics.map((topic) => {
              const delta = deltaByTopicId.get(topic.id)!;
              const isChanged = isChangedCategory(delta.category);
              const isSelected = selectedTopicId === topic.id;
              const isSpotlit = spotlightTopicId === topic.id;
              const matchesFilter = matchesScatterFilter(activeFilter, delta);

              const mutedSteady =
                diffLensOn && !isChanged && !isSelected && !isSpotlit;
              const dimmed =
                (spotlightTopicId !== null && !isSpotlit && !isSelected) ||
                (activeFilter !== "all" && !matchesFilter);

              const cx = toStageX(topic.center.x);
              const cy = toStageY(topic.center.y);
              const rx = toStageRx(topic.spread.rx) * 1.15;
              const ry = toStageRy(topic.spread.ry) * 1.15;
              const fillColor = mutedSteady
                ? "var(--color-muted-foreground)"
                : scatterSwatchColor(topic.colorRank);

              const haloOpacity = getHaloFillOpacity({
                dimmed,
                highlighted: isSelected || isSpotlit,
                mutedSteady,
              });
              const haloStroke = getHaloStrokeColor({
                highlighted: isSelected || isSpotlit,
                isNewInDiff: diffLensOn && delta.category === "new",
                fillColor,
              });
              const haloStrokeWidth = getHaloStrokeWidth({
                highlighted: isSelected || isSpotlit,
                isNewInDiff: diffLensOn && delta.category === "new",
              });
              const haloStrokeOpacity = getHaloStrokeOpacity({
                dimmed,
                mutedSteady,
              });

              return (
                <g
                  key={`halo-${topic.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${topic.name}, ${topic.todayCount} traces`}
                  className="cursor-pointer"
                  onClick={() => onSelectTopic(topic.id)}
                  onMouseEnter={() => onHoverTopic(topic.id)}
                  onMouseLeave={() => onHoverTopic(null)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectTopic(topic.id);
                    }
                  }}
                >
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx}
                    ry={ry}
                    fill={fillColor}
                    fillOpacity={haloOpacity}
                    stroke={haloStroke}
                    strokeWidth={haloStrokeWidth}
                    strokeDasharray={
                      diffLensOn && delta.category === "new" ? "6 4" : undefined
                    }
                    strokeOpacity={haloStrokeOpacity}
                  />
                </g>
              );
            })}

          {/* Scatter points */}
          {!isYesterdayOnly &&
            dots.map((dot) => {
              const delta = dot.topicId
                ? deltaByTopicId.get(dot.topicId)
                : undefined;
              const isChanged = delta
                ? isChangedCategory(delta.category)
                : false;
              const isSelected = dot.topicId === selectedTopicId;
              const isSpotlit = dot.topicId === spotlightTopicId;
              const matchesFilter = matchesScatterFilter(activeFilter, delta);

              const mutedSteady =
                diffLensOn && !isChanged && !isSelected && !isSpotlit;
              const dimmed =
                (spotlightTopicId !== null && !isSpotlit && !isSelected) ||
                (activeFilter !== "all" && !matchesFilter);

              const fill =
                dot.topicId === null || mutedSteady
                  ? "var(--color-muted-foreground)"
                  : scatterSwatchColor(dot.colorRank);

              const dotOpacity = getDotFillOpacity({
                dimmed,
                mutedSteady,
                isUnassigned: dot.topicId === null,
              });

              return (
                <circle
                  key={dot.traceId}
                  cx={toStageX(dot.x)}
                  cy={toStageY(dot.y)}
                  r={isSelected || isSpotlit ? 4.4 : 3.5}
                  fill={fill}
                  fillOpacity={dotOpacity}
                  stroke="var(--color-background)"
                  strokeWidth="1"
                  className={dot.topicId ? "cursor-pointer" : undefined}
                  onClick={() => {
                    if (dot.topicId) onSelectTopic(dot.topicId);
                  }}
                />
              );
            })}

          {/* Historical snapshot baseline halos when viewing baseline only */}
          {isYesterdayOnly &&
            facet.topics
              .filter(
                (t) =>
                  t.continuity !== "new" &&
                  t.continuity !== "split" &&
                  t.continuity !== "merged",
              )
              .map((topic) => {
                const center = topic.yesterdayCenter ?? topic.center;
                const spread = topic.yesterdaySpread ?? topic.spread;
                const cx = toStageX(center.x);
                const cy = toStageY(center.y);
                const baselineCount =
                  baseline === "yesterday"
                    ? topic.yesterdayCount
                    : topic.weekAgoCount;
                return (
                  <g key={`prev-${topic.id}`}>
                    <ellipse
                      cx={cx}
                      cy={cy}
                      rx={toStageRx(spread.rx)}
                      ry={toStageRy(spread.ry)}
                      fill={scatterSwatchColor(topic.colorRank)}
                      fillOpacity={0.18}
                      stroke={scatterSwatchColor(topic.colorRank)}
                      strokeWidth="1.5"
                    />
                    <text
                      x={cx}
                      y={cy}
                      textAnchor="middle"
                      fill="var(--color-foreground)"
                      fontSize="11"
                      fontWeight="700"
                    >
                      {topic.name} ({baselineCount})
                    </text>
                  </g>
                );
              })}

          {/* Topic callout pills on the scatter plot */}
          {!isYesterdayOnly &&
            facet.topics.map((topic) => {
              const delta = deltaByTopicId.get(topic.id)!;
              const isChanged = isChangedCategory(delta.category);
              const isSelected = selectedTopicId === topic.id;
              const isSpotlit = spotlightTopicId === topic.id;
              const shouldShowLabel =
                isSelected ||
                isSpotlit ||
                (diffLensOn ? isChanged : topic.todayCount >= 100);

              if (!shouldShowLabel) return null;

              const cx = toStageX(topic.center.x);
              const cy =
                toStageY(topic.center.y) - toStageRy(topic.spread.ry) - 8;
              const badgeSuffix =
                diffLensOn && isChanged ? ` · ${delta.deltaLabel}` : "";
              const labelText = `${topic.name}${badgeSuffix}`;

              return (
                <g key={`lbl-${topic.id}`} className="pointer-events-none">
                  <text
                    x={cx}
                    y={cy}
                    textAnchor="middle"
                    fill="var(--color-foreground)"
                    fontSize={isSelected || isSpotlit ? "12" : "11"}
                    fontWeight="700"
                    stroke="var(--color-background)"
                    strokeWidth="4"
                    paintOrder="stroke"
                  >
                    {labelText}
                  </text>
                </g>
              );
            })}
        </svg>

        <div className="bg-background/90 text-muted-foreground absolute bottom-3 left-3 z-1 flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1 text-xs shadow-xs backdrop-blur-xs">
          <span className="font-mono tabular-nums">
            {todayTotal.toLocaleString()} traces · {facet.topics.length}{" "}
            clusters
          </span>
          {(version === "v3-structural-diff" || diffLensOn) && (
            <span className="inline-flex items-center gap-1 border-l pl-2">
              <Info size="sm" aria-hidden />
              2D overlay requires aligned UMAP coordinates across runs
              (Procrustes / seeded init)
            </span>
          )}
        </div>
      </div>

      {/* Compact topic rows matching TopicMapExplorer */}
      <div className="flex shrink-0 flex-wrap gap-1.5">
        {facet.topics.map((topic) => {
          const delta = deltaByTopicId.get(topic.id)!;
          const isChanged = isChangedCategory(delta.category);
          const isSelected = selectedTopicId === topic.id;
          const isSpotlit = spotlightTopicId === topic.id;
          const rowClass = getCompactRowClass({
            highlighted: isSelected || isSpotlit,
            mutedSteady: diffLensOn && !isChanged,
          });
          return (
            <button
              key={`row-${topic.id}`}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectTopic(topic.id)}
              onMouseEnter={() => onHoverTopic(topic.id)}
              onMouseLeave={() => onHoverTopic(null)}
              className={cn(
                "inline-flex max-w-60 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
                rowClass,
              )}
            >
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: scatterSwatchColor(topic.colorRank) }}
              />
              <span className="min-w-0 truncate" title={topic.name}>
                {topic.name}
              </span>
              <span className="text-muted-foreground shrink-0 font-mono tabular-nums">
                {topic.todayCount}
              </span>
              {diffLensOn && isChanged && (
                <Badge
                  color={getDeltaBadgeColor(delta.category)}
                  size="sm"
                  text={delta.deltaLabel}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function matchesScatterFilter(
  activeFilter: ChangeFilter,
  delta?: TopicDeltaMetrics,
): boolean {
  if (activeFilter === "all") return true;
  if (activeFilter === "dropped") return false;
  return delta?.category === activeFilter;
}

function getHaloFillOpacity({
  dimmed,
  highlighted,
  mutedSteady,
}: {
  dimmed: boolean;
  highlighted: boolean;
  mutedSteady: boolean;
}): number {
  if (dimmed) return 0.04;
  if (highlighted) return 0.24;
  if (mutedSteady) return 0.06;
  return 0.15;
}

function getHaloStrokeColor({
  highlighted,
  isNewInDiff,
  fillColor,
}: {
  highlighted: boolean;
  isNewInDiff: boolean;
  fillColor: string;
}): string {
  if (highlighted) return "var(--color-foreground)";
  if (isNewInDiff) return "var(--color-primary)";
  return fillColor;
}

function getHaloStrokeWidth({
  highlighted,
  isNewInDiff,
}: {
  highlighted: boolean;
  isNewInDiff: boolean;
}): number {
  if (highlighted) return 2.2;
  if (isNewInDiff) return 2;
  return 1;
}

function getHaloStrokeOpacity({
  dimmed,
  mutedSteady,
}: {
  dimmed: boolean;
  mutedSteady: boolean;
}): number {
  if (dimmed) return 0.15;
  if (mutedSteady) return 0.22;
  return 0.65;
}

function getDotFillOpacity({
  dimmed,
  mutedSteady,
  isUnassigned,
}: {
  dimmed: boolean;
  mutedSteady: boolean;
  isUnassigned: boolean;
}): number {
  if (dimmed) return 0.14;
  if (mutedSteady) return 0.28;
  if (isUnassigned) return 0.35;
  return 0.88;
}

function getCompactRowClass({
  highlighted,
  mutedSteady,
}: {
  highlighted: boolean;
  mutedSteady: boolean;
}): string {
  if (highlighted)
    return "border-foreground bg-muted text-foreground font-bold";
  if (mutedSteady) {
    return "border-border/50 bg-background text-muted-foreground opacity-65 hover:opacity-100";
  }
  return "border-border bg-background hover:bg-muted/70 text-foreground";
}

function getDeltaBadgeColor(
  category: TopicDeltaMetrics["category"],
): "info" | "warning" | "violet" | "teal" | "success" {
  if (category === "new") return "info";
  if (category === "surging") return "warning";
  if (category === "split") return "violet";
  if (category === "merged") return "teal";
  return "success";
}
