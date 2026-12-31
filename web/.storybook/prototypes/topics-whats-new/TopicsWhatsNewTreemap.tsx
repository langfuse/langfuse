import {
  ArrowDownRight,
  ArrowUpRight,
  GitFork,
  GitMerge,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { useElementSize } from "@/src/hooks/useElementSize";
import { layoutTreemap } from "@/src/features/topics/topic-treemap-layout";
import {
  treemapTileClasses,
  unassignedTileClasses,
} from "@/src/features/topics/topic-map-colors";
import { cn } from "@/src/utils/tailwind";
import {
  type BaselineKey,
  type ChangeFilter,
  type DroppedTopic,
  type PrototypeFacet,
  type PrototypeTopic,
  type TopicDeltaMetrics,
  type UxVersion,
  getFacetTotals,
  getTopicDelta,
  isChangedCategory,
} from "./fixture";

type TopicsWhatsNewTreemapProps = {
  version: UxVersion;
  facet: PrototypeFacet;
  baseline: BaselineKey;
  showUnassigned: boolean;
  highlightChanges: boolean;
  showDroppedStrip: boolean;
  activeFilter: ChangeFilter;
  selectedTopicId: string | null;
  selectedDroppedId: string | null;
  spotlightTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onSelectDropped: (droppedId: string) => void;
  onHoverTopic: (topicId: string | null) => void;
};

type TileEntry = {
  id: string;
  name: string;
  count: number;
  layoutWeight: number;
  colorRank: number;
  isUnassigned: boolean;
  topic?: PrototypeTopic;
  delta?: TopicDeltaMetrics;
};

const TILE_GAP = 8;
const BIG_TILE_AREA = 26_000;

export function TopicsWhatsNewTreemap({
  version,
  facet,
  baseline,
  showUnassigned,
  highlightChanges,
  showDroppedStrip,
  activeFilter,
  selectedTopicId,
  selectedDroppedId,
  spotlightTopicId,
  onSelectTopic,
  onSelectDropped,
  onHoverTopic,
}: TopicsWhatsNewTreemapProps) {
  const { todayTotal, baselineTotal } = getFacetTotals(
    facet,
    baseline,
    showUnassigned,
  );

  const entries: TileEntry[] = facet.topics.map((topic) => ({
    id: topic.id,
    name: topic.name,
    count: topic.todayCount,
    layoutWeight: topic.todayCount,
    colorRank: topic.colorRank,
    isUnassigned: false,
    topic,
    delta: getTopicDelta(topic, baseline, todayTotal, baselineTotal),
  }));

  if (showUnassigned && facet.unassignedToday > 0) {
    const assignedSum = entries.reduce((sum, e) => sum + e.count, 0);
    entries.push({
      id: "__unassigned",
      name: "Unassigned",
      count: facet.unassignedToday,
      layoutWeight: Math.min(
        facet.unassignedToday,
        Math.max(1, assignedSum / 9),
      ),
      colorRank: -1,
      isUnassigned: true,
    });
  }

  if (version === "v3-structural-diff") {
    const changedEntries = entries
      .filter((entry) => entry.delta && isChangedCategory(entry.delta.category))
      .sort((a, b) => changePriority(a.delta!) - changePriority(b.delta!));
    const steadyEntries = entries.filter(
      (entry) => !entry.delta || !isChangedCategory(entry.delta.category),
    );
    const steadyTopicEntries = steadyEntries.filter(
      (entry) => !entry.isUnassigned && entry.delta !== undefined,
    );
    const steadyPcts = steadyTopicEntries
      .map((entry) => entry.delta!.deltaPct)
      .filter((pct): pct is number => pct !== null);
    const steadyRangeLabel =
      steadyPcts.length > 0
        ? ` (${formatSignedPct(Math.min(...steadyPcts))} to ${formatSignedPct(Math.max(...steadyPcts))})`
        : "";

    return (
      <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
        <div className="flex min-h-0 flex-[1.15] flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground text-xs font-bold">
              Changed since{" "}
              {baseline === "yesterday" ? "yesterday" : "7 days ago"}{" "}
              <span className="text-muted-foreground font-mono font-normal">
                · {changedEntries.length} topics
              </span>
            </span>
            <span className="text-muted-foreground text-xs">
              Sized by today&apos;s trace count
            </span>
          </div>
          <TreemapBand
            entries={changedEntries}
            total={todayTotal}
            diffLensOn={true}
            showBadges={true}
            activeFilter={activeFilter}
            selectedTopicId={selectedTopicId}
            spotlightTopicId={spotlightTopicId}
            onSelectTopic={onSelectTopic}
            onHoverTopic={onHoverTopic}
            ariaLabel="Changed topics"
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground text-xs font-bold">
              Steady topics{" "}
              <span className="font-mono font-normal">
                · {steadyTopicEntries.length} topics{steadyRangeLabel}
              </span>
            </span>
          </div>
          <TreemapBand
            entries={steadyEntries}
            total={todayTotal}
            diffLensOn={true}
            showBadges={false}
            activeFilter={activeFilter}
            selectedTopicId={selectedTopicId}
            spotlightTopicId={spotlightTopicId}
            onSelectTopic={onSelectTopic}
            onHoverTopic={onHoverTopic}
            ariaLabel="Steady topics"
          />
        </div>

        {facet.dropped.length > 0 && (
          <DroppedFooterStrip
            dropped={facet.dropped}
            baseline={baseline}
            selectedDroppedId={selectedDroppedId}
            onSelectDropped={onSelectDropped}
          />
        )}
      </div>
    );
  }

  const diffLensOn =
    (version === "v1-diff-overlay" && highlightChanges) ||
    (version === "v4-recommended" &&
      (highlightChanges || activeFilter !== "all"));
  const showBadges = diffLensOn;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
      <TreemapBand
        entries={entries}
        total={todayTotal}
        diffLensOn={diffLensOn}
        showBadges={showBadges}
        activeFilter={activeFilter}
        selectedTopicId={selectedTopicId}
        spotlightTopicId={spotlightTopicId}
        onSelectTopic={onSelectTopic}
        onHoverTopic={onHoverTopic}
        ariaLabel="Topics treemap"
      />
      {(showDroppedStrip || activeFilter === "dropped") &&
        facet.dropped.length > 0 && (
          <DroppedFooterStrip
            dropped={facet.dropped}
            baseline={baseline}
            selectedDroppedId={selectedDroppedId}
            onSelectDropped={onSelectDropped}
          />
        )}
    </div>
  );
}

function TreemapBand({
  entries,
  total,
  diffLensOn,
  showBadges,
  activeFilter,
  selectedTopicId,
  spotlightTopicId,
  onSelectTopic,
  onHoverTopic,
  ariaLabel,
}: {
  entries: TileEntry[];
  total: number;
  diffLensOn: boolean;
  showBadges: boolean;
  activeFilter: ChangeFilter;
  selectedTopicId: string | null;
  spotlightTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onHoverTopic: (topicId: string | null) => void;
  ariaLabel: string;
}) {
  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const width = size?.width || 680;
  const height = size?.height || 260;

  const tiles = layoutTreemap(
    entries.map((entry) => ({ ...entry, count: entry.layoutWeight })),
    width,
    height,
    TILE_GAP,
  );

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      className="relative min-h-0 w-full flex-1 overflow-hidden"
    >
      {tiles.map(({ item, x, y, width: tileW, height: tileH }) => {
        const isSelected = item.id === selectedTopicId;
        const isSpotlit =
          spotlightTopicId !== null && item.id === spotlightTopicId;
        const hasSpotlight = spotlightTopicId !== null;
        const delta = item.delta;
        const isChanged = delta ? isChangedCategory(delta.category) : false;

        const matchesFilter = doesDeltaMatchFilter(activeFilter, delta);

        const dimmedBySpotlight = hasSpotlight && !isSpotlit && !isSelected;
        const dimmedByFilter = activeFilter !== "all" && !matchesFilter;
        const mutedSteady =
          diffLensOn && !isChanged && !isSelected && !isSpotlit;

        const big = tileW * tileH > BIG_TILE_AREA;
        const tilePalette = item.isUnassigned
          ? unassignedTileClasses
          : treemapTileClasses(item.colorRank, big);

        const isLarge = tileW >= 210 && tileH >= 120;
        const isMedium = !isLarge && tileW >= 115 && tileH >= 74;
        const isSmall = !isLarge && !isMedium && tileW >= 54 && tileH >= 38;
        const sharePct = total > 0 ? Math.round((item.count / total) * 100) : 0;

        const paddingClass = getTilePaddingClass(isLarge, isMedium, isSmall);
        const surfaceClass = getTileSurfaceClass({
          isSelected,
          mutedSteady,
          tilePalette,
        });
        const titleClass = getTileTitleClass(isLarge, isMedium);
        const beforeText = formatBeforeShareText(sharePct, delta);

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
            onMouseEnter={() => {
              if (!item.isUnassigned) onHoverTopic(item.id);
            }}
            onMouseLeave={() => onHoverTopic(null)}
            style={{
              left: x,
              top: y,
              width: tileW,
              height: tileH,
            }}
            className={cn(
              "absolute flex flex-col justify-between overflow-hidden rounded-md text-left transition-opacity duration-150",
              paddingClass,
              surfaceClass,
              diffLensOn &&
                delta?.category === "new" &&
                !isSelected &&
                "border-primary/70 border-2",
              isSpotlit &&
                !isSelected &&
                "outline-primary outline-2 -outline-offset-2",
              (dimmedBySpotlight || dimmedByFilter) && "opacity-20",
            )}
          >
            <div className="flex w-full items-start justify-between gap-1.5">
              {(isLarge || isMedium || isSmall) && (
                <span
                  className={cn("min-w-0 font-bold leading-snug", titleClass)}
                >
                  {item.name}
                </span>
              )}
              {showBadges && delta && isChanged && (isLarge || isMedium) && (
                <TileDeltaBadge delta={delta} />
              )}
            </div>

            {(isLarge || isMedium) && (
              <div className="flex flex-col gap-0.5">
                <div className="flex items-baseline gap-2">
                  <span
                    className={cn(
                      "font-bold tabular-nums",
                      isLarge ? "text-2xl" : "text-lg",
                    )}
                  >
                    {item.count.toLocaleString()}
                  </span>
                  {showBadges &&
                    delta &&
                    delta.category === "split" &&
                    isLarge &&
                    item.topic?.predecessorNames?.[0] && (
                      <span
                        className="text-muted-foreground truncate text-xs"
                        title={`Split from ${item.topic.predecessorNames[0]}`}
                      >
                        from {item.topic.predecessorNames[0]}
                      </span>
                    )}
                </div>
                {isLarge && (
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {beforeText}
                  </span>
                )}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}

function TileDeltaBadge({ delta }: { delta: TopicDeltaMetrics }) {
  if (delta.category === "new") {
    return <Badge color="info" size="sm" text="New" />;
  }
  if (delta.category === "surging") {
    return (
      <Badge
        color="warning"
        size="sm"
        leadingIcon={ArrowUpRight}
        text={delta.deltaLabel}
      />
    );
  }
  if (delta.category === "split") {
    return (
      <Badge color="violet" size="sm" leadingIcon={GitFork} text="Split" />
    );
  }
  if (delta.category === "merged") {
    return (
      <Badge color="teal" size="sm" leadingIcon={GitMerge} text="Merged" />
    );
  }
  if (delta.category === "cooling") {
    return (
      <Badge
        color="success"
        size="sm"
        leadingIcon={ArrowDownRight}
        text={delta.deltaLabel}
      />
    );
  }
  return <Badge color="filled" size="sm" text={delta.deltaLabel} />;
}

function DroppedFooterStrip({
  dropped,
  baseline,
  selectedDroppedId,
  onSelectDropped,
}: {
  dropped: readonly DroppedTopic[];
  baseline: BaselineKey;
  selectedDroppedId: string | null;
  onSelectDropped: (id: string) => void;
}) {
  return (
    <div className="bg-muted/30 flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2">
      <span className="text-muted-foreground text-xs font-bold">
        Dropped since {baseline === "yesterday" ? "yesterday" : "7d ago"}:
      </span>
      {dropped.map((item) => {
        const prev =
          baseline === "yesterday" ? item.yesterdayCount : item.weekAgoCount;
        const selected = selectedDroppedId === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelectDropped(item.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs transition-colors",
              selected
                ? "border-foreground bg-muted text-foreground font-bold"
                : "border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="line-through">{item.name}</span>
            <span className="font-mono tabular-nums">{prev} → 0</span>
          </button>
        );
      })}
    </div>
  );
}

function doesDeltaMatchFilter(
  activeFilter: ChangeFilter,
  delta?: TopicDeltaMetrics,
): boolean {
  if (activeFilter === "all") return true;
  if (activeFilter === "dropped") return false;
  return delta?.category === activeFilter;
}

function getTilePaddingClass(
  isLarge: boolean,
  isMedium: boolean,
  isSmall: boolean,
): string {
  if (isLarge || isMedium) return "p-3";
  if (isSmall) return "p-2";
  return "p-1";
}

function getTileSurfaceClass({
  isSelected,
  mutedSteady,
  tilePalette,
}: {
  isSelected: boolean;
  mutedSteady: boolean;
  tilePalette: { tile: string; hover: string; active: string };
}): string {
  if (isSelected) {
    return `${tilePalette.active} text-foreground outline-foreground outline-2 -outline-offset-2`;
  }
  if (mutedSteady) {
    return "bg-muted/55 hover:bg-muted text-muted-foreground border border-border/50";
  }
  return `${tilePalette.tile} ${tilePalette.hover} text-foreground/85 hover:text-foreground`;
}

function getTileTitleClass(isLarge: boolean, isMedium: boolean): string {
  if (isLarge) return "line-clamp-3 text-sm";
  if (isMedium) return "line-clamp-2 text-xs";
  return "line-clamp-1 text-xs";
}

function formatBeforeShareText(
  sharePct: number,
  delta?: TopicDeltaMetrics,
): string {
  if (delta && delta.baselineCount > 0 && delta.category !== "split") {
    return `${sharePct}% of traces · ${delta.baselineCount} before`;
  }
  if (delta?.category === "new") {
    return `${sharePct}% of traces · 0 before`;
  }
  return `${sharePct}% of traces`;
}

function changePriority(delta: TopicDeltaMetrics) {
  if (delta.category === "new") return 0;
  if (delta.category === "surging") return 1;
  if (delta.category === "split") return 2;
  if (delta.category === "merged") return 3;
  if (delta.category === "cooling") return 4;
  return 5;
}

function formatSignedPct(value: number): string {
  const rounded = Math.round(value);
  return rounded > 0 ? `+${rounded}%` : `${rounded}%`;
}
