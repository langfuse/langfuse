import { ArrowDownRight, ArrowUpRight, GitFork } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { useElementSize } from "@/src/hooks/useElementSize";
import { layoutTreemap } from "@/src/features/topics/topic-treemap-layout";
import {
  treemapTileClasses,
  unassignedTileClasses,
} from "@/src/features/topics/topic-map-colors";
import { cn } from "@/src/utils/tailwind";
import {
  type ClusteringRun,
  type EvaluatedTopic,
  type GrowthFilter,
  matchesGrowthFilter,
} from "./time-series-fixture";

type TopicsTimeDiffTreemapProps = {
  topics: readonly EvaluatedTopic[];
  activeRun: ClusteringRun;
  baselineRun: ClusteringRun | null;
  showDiff: boolean;
  totalCount: number;
  showUnassigned: boolean;
  growthFilter: GrowthFilter;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
};

type TileEntry = {
  id: string;
  name: string;
  count: number;
  layoutWeight: number;
  colorRank: number;
  isUnassigned: boolean;
  evaluated?: EvaluatedTopic;
};

const TILE_GAP = 8;
const BIG_TILE_AREA = 24_000;

export function TopicsTimeDiffTreemap({
  topics,
  activeRun,
  baselineRun,
  showDiff,
  totalCount,
  showUnassigned,
  growthFilter,
  selectedTopicId,
  onSelectTopic,
}: TopicsTimeDiffTreemapProps) {
  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const width = size?.width || 760;
  const height = size?.height || 480;

  const entries: TileEntry[] = topics.map((evaluated) => ({
    id: evaluated.topic.id,
    name: evaluated.topic.name,
    count: evaluated.count,
    layoutWeight: evaluated.count,
    colorRank: evaluated.topic.colorRank,
    isUnassigned: false,
    evaluated,
  }));

  if (showUnassigned && activeRun.unassignedCount > 0) {
    const assignedSum = entries.reduce((sum, entry) => sum + entry.count, 0);
    entries.push({
      id: "__unassigned",
      name: "Unassigned",
      count: activeRun.unassignedCount,
      layoutWeight: Math.min(
        activeRun.unassignedCount,
        Math.max(1, assignedSum / 9),
      ),
      colorRank: -1,
      isUnassigned: true,
    });
  }

  const tiles = layoutTreemap(
    entries.map((entry) => ({ ...entry, count: entry.layoutWeight })),
    width,
    height,
    TILE_GAP,
  );

  const isComparing = showDiff && baselineRun !== null;
  const activeFilter: GrowthFilter = isComparing ? growthFilter : "all";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden p-4">
      <div
        ref={containerRef}
        role="region"
        aria-label="Topics treemap"
        className="relative min-h-0 w-full flex-1 overflow-hidden"
      >
        {tiles.map(({ item, x, y, width: tileW, height: tileH }) => {
          const isSelected = item.id === selectedTopicId;
          const evaluated = item.evaluated;
          const matchesFilter = doesTileMatchFilter(activeFilter, evaluated);

          const big = tileW * tileH > BIG_TILE_AREA;
          const palette = item.isUnassigned
            ? unassignedTileClasses
            : treemapTileClasses(item.colorRank, big);

          const isLarge = tileW >= 195 && tileH >= 115;
          const isMedium = !isLarge && tileW >= 110 && tileH >= 70;
          const isSmall = !isLarge && !isMedium && tileW >= 54 && tileH >= 38;
          const sharePct =
            totalCount > 0 ? Math.round((item.count / totalCount) * 100) : 0;

          const surfaceClass = getTileSurfaceClass({
            isSelected,
            mutedByFilter: activeFilter !== "all" && !matchesFilter,
            palette,
          });

          const isNewTile =
            isComparing &&
            (evaluated?.status === "new" || evaluated?.status === "split");

          return (
            <button
              key={item.id}
              type="button"
              disabled={item.isUnassigned}
              aria-pressed={isSelected}
              aria-label={`${item.name}, ${item.count} traces`}
              onClick={() => {
                if (!item.isUnassigned) onSelectTopic(item.id);
              }}
              style={{
                left: x,
                top: y,
                width: tileW,
                height: tileH,
              }}
              className={cn(
                "absolute flex flex-col justify-between overflow-hidden rounded-md text-left transition-all duration-200",
                getPaddingClass(isLarge, isMedium, isSmall),
                surfaceClass,
                isNewTile && !isSelected && "border-primary/70 border-2",
                activeFilter !== "all" && !matchesFilter && "opacity-20",
              )}
            >
              <div className="flex w-full items-start justify-between gap-1.5">
                {(isLarge || isMedium || isSmall) && (
                  <span
                    className={cn(
                      "min-w-0 font-bold leading-snug",
                      getTitleSizeClass(isLarge, isMedium),
                    )}
                  >
                    {item.name}
                  </span>
                )}
                {isComparing &&
                  evaluated &&
                  evaluated.deltaLabel &&
                  (isLarge || isMedium) && (
                    <GrowthIndicatorBadge evaluated={evaluated} />
                  )}
              </div>

              {(isLarge || isMedium) && (
                <div className="flex items-end justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-baseline gap-1.5">
                      <span
                        className={cn(
                          "font-bold tabular-nums",
                          isLarge ? "text-2xl" : "text-lg",
                        )}
                      >
                        {item.count.toLocaleString()}
                      </span>
                      {isComparing &&
                        evaluated &&
                        evaluated.baselineCount !== null &&
                        isLarge && (
                          <span className="text-muted-foreground font-mono text-xs tabular-nums">
                            {evaluated.baselineCount} → {item.count}
                          </span>
                        )}
                    </div>
                    {isLarge && (
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {sharePct}% of traces
                        {isComparing && evaluated?.splitFromName
                          ? ` · split from ${evaluated.splitFromName}`
                          : ""}
                      </span>
                    )}
                  </div>

                  {isLarge && isComparing && evaluated && (
                    <MiniTileSparkline evaluated={evaluated} />
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function GrowthIndicatorBadge({ evaluated }: { evaluated: EvaluatedTopic }) {
  if (evaluated.status === "new") {
    return <Badge color="info" size="sm" text="New" />;
  }
  if (evaluated.status === "split") {
    return (
      <Badge color="violet" size="sm" leadingIcon={GitFork} text="Split" />
    );
  }
  if (evaluated.status === "growing" && evaluated.deltaLabel) {
    return (
      <Badge
        color="warning"
        size="sm"
        leadingIcon={ArrowUpRight}
        text={evaluated.deltaLabel}
      />
    );
  }
  if (evaluated.status === "shrinking" && evaluated.deltaLabel) {
    return (
      <Badge
        color="success"
        size="sm"
        leadingIcon={ArrowDownRight}
        text={evaluated.deltaLabel}
      />
    );
  }
  return <Badge color="filled" size="sm" text={evaluated.deltaLabel ?? "0%"} />;
}

function MiniTileSparkline({ evaluated }: { evaluated: EvaluatedTopic }) {
  const maxVal = Math.max(1, ...evaluated.sparkline.map((pt) => pt.count));
  const width = 52;
  const height = 18;
  const count = Math.max(1, evaluated.sparkline.length - 1);
  const points = evaluated.sparkline
    .map((pt, idx) => {
      const x = (idx / count) * width;
      const y = height - (pt.count / maxVal) * (height - 3) - 1.5;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 opacity-75"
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

function doesTileMatchFilter(
  growthFilter: GrowthFilter,
  evaluated?: EvaluatedTopic,
): boolean {
  if (growthFilter === "all") return true;
  if (!evaluated) return false;
  return matchesGrowthFilter(evaluated, growthFilter);
}

function getPaddingClass(
  isLarge: boolean,
  isMedium: boolean,
  isSmall: boolean,
): string {
  if (isLarge || isMedium) return "p-3";
  if (isSmall) return "p-2";
  return "p-1";
}

function getTitleSizeClass(isLarge: boolean, isMedium: boolean): string {
  if (isLarge) return "line-clamp-3 text-sm";
  if (isMedium) return "line-clamp-2 text-xs";
  return "line-clamp-1 text-xs";
}

function getTileSurfaceClass({
  isSelected,
  mutedByFilter,
  palette,
}: {
  isSelected: boolean;
  mutedByFilter: boolean;
  palette: { tile: string; hover: string; active: string };
}): string {
  if (isSelected) {
    return `${palette.active} text-foreground outline-foreground outline-2 -outline-offset-2`;
  }
  if (mutedByFilter) {
    return "bg-muted/50 text-muted-foreground border border-border/50";
  }
  return `${palette.tile} ${palette.hover} text-foreground/85 hover:text-foreground`;
}
