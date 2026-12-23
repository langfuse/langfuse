import { ArrowLeft, EyeOff } from "@langfuse/icons";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { Button } from "@/src/components/design-system/Button/Button";
import { useElementSize } from "@/src/hooks/useElementSize.pure";
import { cn } from "@/src/utils/tailwind";
import { shareLabel, topicValue } from "./topic-value-display";
import { type TopicDisplay } from "./prepare-topic-display";
import { layoutTreemap } from "./topic-treemap-layout";
import {
  BIG_TILE_AREA,
  COUNT_SIZE,
  layoutTiles,
  NAME_SIZE,
  TILE_GAP,
  tileTier,
  TopicTreemap,
} from "./TopicTreemap";
import { useEscapeToShowAll } from "./TopicGroupZoomOut";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  groupNoun,
  TopicGroupRail,
  railItems,
  topicCountLabel,
} from "./TopicGroupRail";
import {
  type TopicGroupControls,
  type TopicGroupDisplay,
} from "./topic-groups";
import { TopicsCenteredState } from "./TopicsCenteredState";

/** Each shown group keeps at least this share of the area, so small groups stay readable. */
const MIN_GROUP_SHARE = 0.08;
/** Frame header height (px) in the all-topics layout. */
const FRAME_HEADER = 24;
const FRAME_PADDING = 4;
/** Subtopic names on a group tile need about this much room. */
const SUBTOPICS_MIN = { width: 200 };

/** Height (px) kept free of subtopic lines: padding, a two-line name, the share and the topic count. */
const SUBTOPICS_RESERVED = 170;
/** A group tile stacks the topic count under its share from this height (px); shorter tiles keep both in one row. */
const STACKED_VALUE_MIN_HEIGHT = 120;

/** Whole subtopic lines (22px) that fit on a group tile of this height; at most 4. */
function subtopicLineCount(height: number) {
  return Math.max(
    0,
    Math.min(4, Math.floor((height - SUBTOPICS_RESERVED) / 22)),
  );
}

type TopicGroupTreemapProps = {
  total: number;
  groups: TopicGroupDisplay[];
  unassigned?: TopicDisplay;
  controls: TopicGroupControls;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
};

/**
 * Groups first (one tile per shown group), one open group at full size, or
 * every group as a frame around its topics. Collapsed groups and Unassigned
 * sit in the rail on the right.
 */
export function TopicGroupTreemap({
  total,
  groups,
  unassigned,
  controls,
  selectedTopicId,
  onSelectTopic,
}: TopicGroupTreemapProps) {
  const openGroup = groups.find((group) => group.id === controls.openGroupId);
  // The map lays out largest first; the menu and rail keep the label order.
  const shown = groups
    .filter((group) => controls.shownGroupIds.has(group.id))
    .toSorted((a, b) => b.count - a.count);
  const mapUnassigned = controls.showUnassigned ? unassigned : undefined;
  const items = railItems({
    groups,
    total,
    controls,
    unassigned,
    selectedTopicId,
    onSelectTopic,
  });
  function content() {
    if (openGroup)
      return (
        <OpenGroupFrame
          groups={groups}
          open={openGroup}
          total={total}
          controls={controls}
          selectedTopicId={selectedTopicId}
          onSelectTopic={onSelectTopic}
        />
      );
    if (shown.length === 0 && !mapUnassigned)
      return (
        <TopicsCenteredState
          icon={<EyeOff size="lg" color="muted" aria-hidden />}
          title="No groups shown"
          body="Every group is collapsed. Show one from the rail or reset your view."
        >
          <Button
            text="Reset to default"
            variant="secondary"
            size="sm"
            onClick={controls.reset}
          />
        </TopicsCenteredState>
      );
    return (
      <GroupArea>
        {(size) =>
          controls.layout === "topics" ? (
            <NestedGroups
              groups={shown}
              unassigned={mapUnassigned}
              size={size}
              total={total}
              selectedTopicId={selectedTopicId}
              onSelectTopic={onSelectTopic}
              onOpenGroup={controls.openGroup}
            />
          ) : (
            <GroupTiles
              groups={shown}
              unassigned={mapUnassigned}
              size={size}
              total={total}
              selectedTopicId={selectedTopicId}
              onSelectTopic={onSelectTopic}
              onOpenGroup={controls.openGroup}
            />
          )
        }
      </GroupArea>
    );
  }
  return (
    // The container spans the rail, so the map's right inset gives way to the rail at tile spacing.
    <div className="@container flex min-h-0 min-w-0 flex-1 gap-2">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{content()}</div>
      {items.length > 0 && <TopicGroupRail items={items} />}
    </div>
  );
}

/**
 * An open group as one frame around its topics. Its header switches to
 * another group; the back button and Escape go back to all groups.
 */
function OpenGroupFrame({
  groups,
  open,
  total,
  controls,
  selectedTopicId,
  onSelectTopic,
}: {
  groups: TopicGroupDisplay[];
  open: TopicGroupDisplay;
  total: number;
  controls: TopicGroupControls;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
}) {
  const showAll = () => controls.openGroup(null);
  useEscapeToShowAll(showAll);
  const noun = groupNoun(groups);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col p-4">
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col rounded-md border",
          open.frame,
        )}
      >
        <div className="flex shrink-0 items-center gap-0.5 px-1 pt-1">
          <IconButton
            label={`Back to all ${noun}`}
            icon={ArrowLeft}
            size="xs"
            onClick={showAll}
          />
          <DropdownMenu
            noCapture
            ariaLabel={`Switch ${noun.slice(0, -1)}`}
            items={groups.map((group) => ({
              id: group.id,
              type: "item" as const,
              title: group.name,
              badge: topicValue(group.count, total).primary,
              onClick: () => controls.openGroup(group.id),
            }))}
          >
            {({ getTriggerProps }) => (
              <button
                {...getTriggerProps()}
                type="button"
                className="hover:bg-accent flex min-w-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-bold"
              >
                <span className="truncate" title={open.name}>
                  {open.name}
                </span>
                <span className="text-muted-foreground shrink-0 font-normal">
                  · {topicValue(open.count, total).primary}
                </span>
                <DropdownIndicator />
              </button>
            )}
          </DropdownMenu>
        </div>
        <TopicTreemap
          total={total}
          topics={open.topics}
          selectedTopicId={selectedTopicId}
          onSelectTopic={onSelectTopic}
          inset="frame"
        />
      </div>
    </div>
  );
}

const GROUP_TILE_PADDING: Record<ReturnType<typeof tileTier>, string> = {
  tiny: "p-0",
  small: "p-2",
  medium: "p-3",
  large: "p-3",
};

type Size = { width: number; height: number };

/** Measures the tile area with the same insets as the topic treemap, so switching layouts never shifts it. */
function GroupArea({
  children,
}: {
  children: (size: Size) => React.ReactNode;
}) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden py-4 pl-4">
        <section
          ref={ref}
          aria-label="Topic groups"
          className="relative h-full w-[min(100%,100cqw_-_2rem)]"
        >
          {size && size.width > 0 && children(size)}
        </section>
      </div>
    </div>
  );
}

/** Group areas plus Unassigned as a plain tile when it is on the map. */
function layoutGroups(
  groups: TopicGroupDisplay[],
  unassigned: TopicDisplay | undefined,
  size: Size,
) {
  const entries = [
    ...groups.map((group) => ({ group, count: group.count })),
    ...(unassigned ? [{ topic: unassigned, count: unassigned.count }] : []),
  ];
  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  const floor = total * MIN_GROUP_SHARE;
  return layoutTreemap(
    entries.map((entry) => ({
      entry,
      count: Math.max(entry.count, floor, 1),
    })),
    size.width,
    size.height,
    TILE_GAP,
  );
}

function UnassignedTile({
  topic,
  total,
  rect,
  selectedTopicId,
  onSelectTopic,
}: {
  topic: TopicDisplay;
  total: number;
  rect: { left: number; top: number; width: number; height: number };
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
}) {
  return (
    <TopicTreemap.Tile
      topic={topic}
      total={total}
      colors={
        rect.width * rect.height > BIG_TILE_AREA
          ? topic.tiles.big
          : topic.tiles.small
      }
      isSelected={topic.id === selectedTopicId}
      onSelect={onSelectTopic}
      rect={rect}
      tier={tileTier(rect.width, rect.height)}
      previewOnSelect={false}
      capped={false}
    />
  );
}

function GroupTiles({
  groups,
  unassigned,
  size,
  total,
  selectedTopicId,
  onSelectTopic,
  onOpenGroup,
}: {
  groups: TopicGroupDisplay[];
  unassigned?: TopicDisplay;
  size: Size;
  total: number;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onOpenGroup: (groupId: string) => void;
}) {
  return layoutGroups(groups, unassigned, size).map(
    ({ item: { entry }, x, y, width, height }) => {
      if (!("group" in entry))
        return (
          <UnassignedTile
            key={entry.topic.id}
            topic={entry.topic}
            total={total}
            rect={{ left: x, top: y, width, height }}
            selectedTopicId={selectedTopicId}
            onSelectTopic={onSelectTopic}
          />
        );
      const { group } = entry;
      const tier = tileTier(width, height);
      const colors =
        width * height > BIG_TILE_AREA ? group.tiles.big : group.tiles.small;
      const value = topicValue(group.count, total);
      const subtopicLines =
        width >= SUBTOPICS_MIN.width ? subtopicLineCount(height) : 0;
      // A wide tile under the medium height still has room for its share.
      const showValue =
        tier === "large" || tier === "medium" || (width >= 112 && height >= 64);
      const tile = (triggerProps: Record<string, unknown>) => (
        <button
          {...triggerProps}
          type="button"
          onClick={() => onOpenGroup(group.id)}
          aria-label={`${group.name}, ${topicCountLabel(group.topics.length)}, ${group.count} traces`}
          style={{ left: x, top: y, width, height }}
          className={cn(
            "text-muted-foreground hover:text-foreground absolute flex flex-col justify-between gap-2 overflow-hidden rounded-md text-left",
            GROUP_TILE_PADDING[tier],
            colors.tile,
            colors.hover,
          )}
        >
          {tier !== "tiny" && (
            <span className="flex min-h-0 flex-col gap-1">
              <span
                className={cn(
                  "text-foreground shrink-0 font-bold",
                  NAME_SIZE[tier],
                  showValue && height < 92 ? "line-clamp-1" : "line-clamp-2",
                )}
              >
                {group.name}
              </span>
              {subtopicLines > 0 && (
                <span className="mt-1 flex flex-col text-base leading-5.5">
                  {group.topics.slice(0, subtopicLines).map((topic) => (
                    <span
                      key={topic.id}
                      className="truncate"
                      title={topic.name}
                    >
                      {topic.name}
                    </span>
                  ))}
                </span>
              )}
            </span>
          )}
          {showValue && (
            <span
              className={cn(
                "flex shrink-0",
                height >= STACKED_VALUE_MIN_HEIGHT
                  ? "flex-col gap-0.5"
                  : "items-baseline justify-between gap-2",
              )}
            >
              <span
                className={cn(
                  "text-foreground shrink-0 font-bold tabular-nums",
                  COUNT_SIZE[tier],
                )}
              >
                {value.primary}
              </span>
              <span className="min-w-0 overflow-hidden text-xs whitespace-nowrap">
                {topicCountLabel(group.topics.length)}
              </span>
            </span>
          )}
        </button>
      );
      return (
        <CustomTooltip
          key={group.id}
          placement="top"
          // Small tiles clip or drop the name and value, so hover shows them.
          enabled={tier === "small" || tier === "tiny"}
          content={
            <span className="ph-no-capture flex flex-col gap-0.5">
              <span className="font-bold">{group.name}</span>
              <span className="text-muted-foreground text-xs">
                {topicCountLabel(group.topics.length)} ·{" "}
                {group.count.toLocaleString()} traces ·{" "}
                {shareLabel(group.count, total)} of traces
              </span>
            </span>
          }
        >
          {({ getTriggerProps }) => tile(getTriggerProps())}
        </CustomTooltip>
      );
    },
  );
}

function NestedGroups({
  groups,
  unassigned,
  size,
  total,
  selectedTopicId,
  onSelectTopic,
  onOpenGroup,
}: {
  groups: TopicGroupDisplay[];
  unassigned?: TopicDisplay;
  size: Size;
  total: number;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onOpenGroup: (groupId: string) => void;
}) {
  return layoutGroups(groups, unassigned, size).map(
    ({ item: { entry }, x, y, width, height }) => {
      if (!("group" in entry))
        return (
          <UnassignedTile
            key={entry.topic.id}
            topic={entry.topic}
            total={total}
            rect={{ left: x, top: y, width, height }}
            selectedTopicId={selectedTopicId}
            onSelectTopic={onSelectTopic}
          />
        );
      const { group } = entry;
      const inner = {
        width: width - 2 * FRAME_PADDING - 2,
        height: height - FRAME_HEADER - FRAME_PADDING - 2,
      };
      return (
        <div
          key={group.id}
          role="group"
          aria-label={group.name}
          style={{ left: x, top: y, width, height }}
          className={cn(
            "absolute flex flex-col overflow-hidden rounded-md border",
            group.frame,
          )}
        >
          <button
            type="button"
            onClick={() => onOpenGroup(group.id)}
            className="hover:bg-accent flex shrink-0 items-center gap-1 overflow-hidden px-2 text-left text-xs font-bold"
            style={{ height: FRAME_HEADER }}
          >
            <span className="truncate" title={group.name}>
              {group.name}
            </span>
            <span className="text-muted-foreground shrink-0 font-normal">
              · {topicValue(group.count, total).primary}
            </span>
          </button>
          <div
            className="relative"
            style={{
              marginLeft: FRAME_PADDING,
              width: inner.width,
              height: inner.height,
            }}
          >
            {inner.width > 0 &&
              inner.height > 0 &&
              layoutTiles(group.topics, inner.width, inner.height).map(
                (tile) => (
                  <TopicTreemap.Tile
                    key={tile.item.id}
                    topic={tile.item}
                    total={total}
                    colors={
                      tile.width * tile.height > BIG_TILE_AREA
                        ? tile.item.tiles.big
                        : tile.item.tiles.small
                    }
                    isSelected={tile.item.id === selectedTopicId}
                    onSelect={onSelectTopic}
                    rect={{
                      left: tile.x,
                      top: tile.y,
                      width: tile.width,
                      height: tile.height,
                    }}
                    tier={tileTier(tile.width, tile.height)}
                    previewOnSelect={false}
                    capped={tile.capped}
                  />
                ),
              )}
          </div>
        </div>
      );
    },
  );
}
