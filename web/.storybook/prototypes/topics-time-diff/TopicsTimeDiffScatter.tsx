import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  GitFork,
  LocateFixed,
  Minus,
  Plus,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { scatterSwatchColor } from "@/src/features/topics/topic-map-colors";
import { cn } from "@/src/utils/tailwind";
import {
  type ClusteringRun,
  type EvaluatedTopic,
  type GrowthFilter,
  type TopicSortKey,
  generateRunScatterDots,
  matchesGrowthFilter,
} from "./time-series-fixture";

type TopicsTimeDiffScatterProps = {
  topics: readonly EvaluatedTopic[];
  activeRun: ClusteringRun;
  baselineRun: ClusteringRun | null;
  showDiff: boolean;
  totalCount: number;
  showUnassigned: boolean;
  growthFilter: GrowthFilter;
  sortBy: TopicSortKey;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onChangeSort: (sort: TopicSortKey) => void;
};

const STAGE_WIDTH = 1000;
const STAGE_HEIGHT = 600;

function toStageX(x: number): number {
  return STAGE_WIDTH / 2 + x * 6.3;
}

function toStageY(y: number): number {
  return STAGE_HEIGHT / 2 + 16 - y * 5.2;
}

function toStageRx(rx: number): number {
  return rx * 7.2;
}

function toStageRy(ry: number): number {
  return ry * 6.4;
}

export function TopicsTimeDiffScatter({
  topics,
  activeRun,
  baselineRun,
  showDiff,
  totalCount,
  showUnassigned,
  growthFilter,
  sortBy,
  selectedTopicId,
  onSelectTopic,
  onChangeSort,
}: TopicsTimeDiffScatterProps) {
  const [zoom, setZoom] = useState(1);
  const [hoveredTopicId, setHoveredTopicId] = useState<string | null>(null);

  const isComparing = showDiff && baselineRun !== null;
  const activeFilter: GrowthFilter = isComparing ? growthFilter : "all";
  const dots = generateRunScatterDots(
    topics,
    activeRun.unassignedCount,
    showUnassigned,
  );

  const entryById = new Map<string, EvaluatedTopic>();
  for (const entry of topics) {
    entryById.set(entry.topic.id, entry);
  }

  const hoveredEntry = hoveredTopicId ? entryById.get(hoveredTopicId) : null;

  const viewWidth = STAGE_WIDTH / zoom;
  const viewHeight = STAGE_HEIGHT / zoom;
  const viewX = (STAGE_WIDTH - viewWidth) / 2;
  const viewY = (STAGE_HEIGHT - viewHeight) / 2;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
      <div className="bg-muted/10 relative min-h-0 flex-[1.35] overflow-hidden rounded-lg border">
        <div className="bg-background/90 absolute top-3 right-3 z-20 flex items-center gap-0.5 rounded-md border p-0.5 shadow-xs">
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

        {/* Hover metadata card */}
        {hoveredEntry && (
          <div className="bg-background/95 pointer-events-none absolute top-3 left-3 z-20 flex max-w-xs flex-col gap-1 rounded-md border px-3 py-2 shadow-sm backdrop-blur-xs">
            <div className="flex items-center justify-between gap-2">
              <span
                className="truncate text-xs font-bold"
                title={hoveredEntry.topic.name}
              >
                {hoveredEntry.topic.name}
              </span>
              {isComparing && hoveredEntry.deltaLabel && (
                <ScatterDeltaBadge entry={hoveredEntry} />
              )}
            </div>
            <div className="text-muted-foreground font-mono text-xs tabular-nums">
              {hoveredEntry.count.toLocaleString()} traces (
              {Math.round(hoveredEntry.share * 100)}%)
              {isComparing && hoveredEntry.baselineCount !== null
                ? ` · was ${hoveredEntry.baselineCount} on ${baselineRun.shortLabel}`
                : ""}
            </div>
          </div>
        )}

        <svg
          role="img"
          aria-label="Topic scatter map"
          viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`}
          className="h-full w-full select-none"
        >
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

          {/* Cluster halos */}
          {topics.map((entry) => {
            const isSelected = selectedTopicId === entry.topic.id;
            const isHovered = hoveredTopicId === entry.topic.id;
            const matchesFilter = matchesGrowthFilter(entry, activeFilter);
            const dimmed =
              (activeFilter !== "all" && !matchesFilter) ||
              (hoveredTopicId !== null && !isHovered && !isSelected);

            const cx = toStageX(entry.center.x);
            const cy = toStageY(entry.center.y);
            const rx = toStageRx(entry.spread.rx) * 1.15;
            const ry = toStageRy(entry.spread.ry) * 1.15;
            const fillColor = scatterSwatchColor(entry.topic.colorRank);
            const isNewRing =
              isComparing &&
              (entry.status === "new" || entry.status === "split");

            return (
              <g
                key={`halo-${entry.topic.id}`}
                role="button"
                tabIndex={0}
                aria-label={`${entry.topic.name}, ${entry.count} traces`}
                className="cursor-pointer"
                onClick={() => onSelectTopic(entry.topic.id)}
                onMouseEnter={() => setHoveredTopicId(entry.topic.id)}
                onMouseLeave={() => setHoveredTopicId(null)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectTopic(entry.topic.id);
                  }
                }}
              >
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={fillColor}
                  fillOpacity={getHaloFillOpacity(
                    dimmed,
                    isSelected || isHovered,
                  )}
                  stroke={getHaloStroke(
                    isSelected || isHovered,
                    isNewRing,
                    fillColor,
                  )}
                  strokeWidth={getHaloStrokeWidth(
                    isSelected || isHovered,
                    isNewRing,
                  )}
                  strokeDasharray={isNewRing ? "6 4" : undefined}
                  strokeOpacity={dimmed ? 0.18 : 0.72}
                />
              </g>
            );
          })}

          {/* Dots */}
          {dots.map((dot) => {
            const entry = dot.topicId ? entryById.get(dot.topicId) : undefined;
            const isSelected = dot.topicId === selectedTopicId;
            const isHovered = dot.topicId === hoveredTopicId;
            const matchesFilter = doesDotMatchFilter(activeFilter, entry);
            const dimmed =
              (activeFilter !== "all" && !matchesFilter) ||
              (hoveredTopicId !== null && !isHovered && !isSelected);

            const fill =
              dot.topicId === null
                ? "var(--color-muted-foreground)"
                : scatterSwatchColor(dot.colorRank);

            return (
              <circle
                key={dot.id}
                cx={toStageX(dot.x)}
                cy={toStageY(dot.y)}
                r={isSelected || isHovered ? 4.3 : 3.4}
                fill={fill}
                fillOpacity={getDotOpacity(dimmed, dot.topicId === null)}
                stroke="var(--color-background)"
                strokeWidth="1"
                className={dot.topicId ? "cursor-pointer" : undefined}
                onClick={() => {
                  if (dot.topicId) onSelectTopic(dot.topicId);
                }}
              />
            );
          })}

          {/* Labels with inline growth metadata when comparing */}
          {topics.map((entry) => {
            const isSelected = selectedTopicId === entry.topic.id;
            const isHovered = hoveredTopicId === entry.topic.id;
            const matchesFilter = matchesGrowthFilter(entry, activeFilter);
            const showLabel =
              isSelected ||
              isHovered ||
              (activeFilter !== "all" && matchesFilter) ||
              (isComparing && entry.status !== "steady") ||
              entry.count >= 110;

            if (!showLabel) return null;

            const cx = toStageX(entry.center.x);
            const cy =
              toStageY(entry.center.y) - toStageRy(entry.spread.ry) - 8;
            const suffix =
              isComparing && entry.deltaLabel && entry.status !== "steady"
                ? ` · ${entry.deltaLabel}`
                : "";

            return (
              <text
                key={`lbl-${entry.topic.id}`}
                x={cx}
                y={cy}
                textAnchor="middle"
                fill="var(--color-foreground)"
                fontSize={isSelected || isHovered ? "12" : "11"}
                fontWeight="700"
                stroke="var(--color-background)"
                strokeWidth="4"
                paintOrder="stroke"
                className="pointer-events-none"
              >
                {entry.topic.name}
                {suffix}
              </text>
            );
          })}
        </svg>

        <div className="bg-background/90 text-muted-foreground absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-xs shadow-xs backdrop-blur-xs">
          <span>
            {totalCount.toLocaleString()} traces · {topics.length} clusters ·{" "}
            {activeRun.shortLabel}
          </span>
          {isComparing && (
            <span className="border-l pl-2">vs. {baselineRun.shortLabel}</span>
          )}
        </div>
      </div>

      {/* Sortable topic list below scatter with growth metainformation + sparklines */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        <div className="bg-muted/25 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5">
          <span className="text-xs font-bold">
            Topics on {activeRun.shortLabel}
            <span className="text-muted-foreground ml-1 font-mono font-normal">
              ({topics.length})
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-muted-foreground mr-1 text-xs">Sort:</span>
            <SortPill
              label="Volume"
              active={sortBy === "volume"}
              onClick={() => onChangeSort("volume")}
            />
            {isComparing && (
              <>
                <SortPill
                  label="New first"
                  active={sortBy === "new_first"}
                  onClick={() => onChangeSort("new_first")}
                />
                <SortPill
                  label="Growing"
                  active={sortBy === "growth_desc"}
                  onClick={() => onChangeSort("growth_desc")}
                />
                <SortPill
                  label="Shrinking"
                  active={sortBy === "growth_asc"}
                  onClick={() => onChangeSort("growth_asc")}
                />
              </>
            )}
          </div>
        </div>

        <div className="divide-y overflow-y-auto">
          {topics.map((entry) => {
            const isSelected = selectedTopicId === entry.topic.id;
            const matchesFilter = matchesGrowthFilter(entry, activeFilter);
            return (
              <button
                key={`list-${entry.topic.id}`}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectTopic(entry.topic.id)}
                onMouseEnter={() => setHoveredTopicId(entry.topic.id)}
                onMouseLeave={() => setHoveredTopicId(null)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors",
                  isSelected
                    ? "bg-muted text-foreground font-bold"
                    : "bg-background hover:bg-muted/40 text-foreground",
                  activeFilter !== "all" && !matchesFilter && "opacity-35",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: scatterSwatchColor(
                        entry.topic.colorRank,
                      ),
                    }}
                  />
                  <span className="min-w-0 truncate" title={entry.topic.name}>
                    {entry.topic.name}
                  </span>
                </span>

                <span className="flex shrink-0 items-center gap-3">
                  {isComparing && <InlineSparkline entry={entry} />}
                  <span className="text-muted-foreground w-24 text-right font-mono tabular-nums">
                    {entry.count.toLocaleString()}
                    {isComparing && entry.baselineCount !== null
                      ? ` (${entry.baselineCount})`
                      : ""}
                  </span>
                  <span className="flex w-20 justify-end">
                    {isComparing && entry.deltaLabel ? (
                      <ScatterDeltaBadge entry={entry} />
                    ) : (
                      <span className="text-muted-foreground font-mono tabular-nums">
                        {Math.round(entry.share * 100)}%
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function SortPill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-sm px-2 py-0.5 text-xs transition-colors",
        active
          ? "bg-foreground text-background font-bold"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function ScatterDeltaBadge({ entry }: { entry: EvaluatedTopic }) {
  if (entry.status === "new") {
    return <Badge color="info" size="sm" text="New" />;
  }
  if (entry.status === "split") {
    return (
      <Badge color="violet" size="sm" leadingIcon={GitFork} text="Split" />
    );
  }
  if (entry.status === "growing" && entry.deltaLabel) {
    return (
      <Badge
        color="warning"
        size="sm"
        leadingIcon={ArrowUpRight}
        text={entry.deltaLabel}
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
      />
    );
  }
  return <Badge color="filled" size="sm" text={entry.deltaLabel ?? "0%"} />;
}

function InlineSparkline({ entry }: { entry: EvaluatedTopic }) {
  const maxVal = Math.max(1, ...entry.sparkline.map((pt) => pt.count));
  const width = 44;
  const height = 14;
  const denom = Math.max(1, entry.sparkline.length - 1);
  const points = entry.sparkline
    .map((pt, idx) => {
      const x = (idx / denom) * width;
      const y = height - (pt.count / maxVal) * (height - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="text-muted-foreground shrink-0"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

function doesDotMatchFilter(
  growthFilter: GrowthFilter,
  entry?: EvaluatedTopic,
): boolean {
  if (growthFilter === "all") return true;
  if (!entry) return false;
  return matchesGrowthFilter(entry, growthFilter);
}

function getHaloFillOpacity(dimmed: boolean, highlighted: boolean): number {
  if (dimmed) return 0.05;
  if (highlighted) return 0.24;
  return 0.14;
}

function getHaloStroke(
  highlighted: boolean,
  isNewRing: boolean,
  fillColor: string,
): string {
  if (highlighted) return "var(--color-foreground)";
  if (isNewRing) return "var(--color-primary)";
  return fillColor;
}

function getHaloStrokeWidth(highlighted: boolean, isNewRing: boolean): number {
  if (highlighted) return 2.2;
  if (isNewRing) return 2;
  return 1;
}

function getDotOpacity(dimmed: boolean, isUnassigned: boolean): number {
  if (dimmed) return 0.14;
  if (isUnassigned) return 0.35;
  return 0.88;
}
