import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { useElementSize } from "@/src/hooks/useElementSize.pure";
import { cn } from "@/src/utils/tailwind";
import { shareLabel, topicValue } from "./topic-value-display";
import { type TopicDisplay } from "./prepare-topic-display";
import {
  type TopicGroupControls,
  type TopicGroupDisplay,
} from "./topic-groups";

export type RailItem = {
  id: string;
  name: string;
  detail: string;
  count: number;
  /** Trace count and share, shown on hover. */
  counts: string;
  color?: string;
  selected?: boolean;
  onClick: () => void;
};

/** "labels" when every group is a facet label, else "groups". */
export function groupNoun(groups: readonly TopicGroupDisplay[]) {
  return groups.every((group) => group.kind === "label") ? "labels" : "groups";
}

/** Collapsed groups and Unassigned beside the map; none while a group is open. */
export function railItems({
  groups,
  total,
  controls,
  unassigned,
  selectedTopicId,
  onSelectTopic,
}: {
  groups: readonly TopicGroupDisplay[];
  /** All traces in the window; shares are of this. */
  total: number;
  controls: TopicGroupControls;
  unassigned?: TopicDisplay;
  selectedTopicId?: string | null;
  onSelectTopic?: (topicId: string) => void;
}): RailItem[] {
  if (controls.openGroupId) return [];
  const items: RailItem[] = [];
  const value = (count: number) => topicValue(count, total).primary;
  const counts = (count: number) =>
    `${count.toLocaleString()} traces · ${shareLabel(count, total)} of traces`;
  for (const group of groups) {
    if (controls.shownGroupIds.has(group.id)) continue;
    items.push({
      id: group.id,
      name: group.name,
      detail: value(group.count),
      count: group.count,
      counts: counts(group.count),
      color: group.color,
      onClick: () => controls.openGroup(group.id),
    });
  }
  if (unassigned && !controls.showUnassigned && onSelectTopic)
    items.push({
      id: unassigned.id,
      name: unassigned.name,
      detail: value(unassigned.count),
      count: unassigned.count,
      counts: counts(unassigned.count),
      color: unassigned.color,
      selected: selectedTopicId === unassigned.id,
      onClick: () => onSelectTopic(unassigned.id),
    });
  return items;
}

export function topicCountLabel(count: number) {
  return `${count.toLocaleString()} ${count === 1 ? "topic" : "topics"}`;
}

const RAIL_BUTTON =
  "bg-muted hover:bg-accent text-muted-foreground hover:text-foreground flex min-h-0 w-full overflow-hidden rounded-md p-2 text-left";

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

/** Rail items are at least 56px tall with 8px between them, inside 16px of vertical padding. */
const RAIL_ITEM = 56;
const RAIL_GAP = 8;
const RAIL_PADDING = 32;

/** Beside the treemap, filling its height by dampened trace counts; what does not fit goes behind "N more". */
export function TopicGroupRail({ items }: { items: RailItem[] }) {
  const [ref, size] = useElementSize<HTMLUListElement>();
  const sorted = items.toSorted((a, b) => b.count - a.count);
  const fit = size
    ? Math.max(
        1,
        Math.floor(
          (size.height - RAIL_PADDING + RAIL_GAP) / (RAIL_ITEM + RAIL_GAP),
        ),
      )
    : sorted.length;
  const overflowing = sorted.length > fit;
  const visible = overflowing ? sorted.slice(0, fit - 1) : sorted;
  const hidden = overflowing ? sorted.slice(fit - 1) : [];
  return (
    <ul
      ref={ref}
      aria-label="Other groups"
      className="flex min-h-0 w-33 shrink-0 flex-col gap-2 overflow-hidden py-4 pr-4"
    >
      {visible.map((item) => (
        <li
          key={item.id}
          className="flex min-h-14 min-w-0"
          // Heights follow the square root of the counts, so a dominant group cannot squeeze the rest.
          style={{ flexGrow: Math.sqrt(Math.max(1, item.count)), flexBasis: 0 }}
        >
          <CustomTooltip
            placement="left"
            content={
              <span className="ph-no-capture flex flex-col gap-0.5">
                <span className="font-bold">{item.name}</span>
                <span className="text-muted-foreground text-xs">
                  {item.counts}
                </span>
              </span>
            }
          >
            {({ getTriggerProps }) => (
              <button
                {...getTriggerProps()}
                type="button"
                onClick={item.onClick}
                aria-pressed={item.selected}
                className={cn(
                  RAIL_BUTTON,
                  "flex-col items-start gap-0.5",
                  item.selected && "bg-accent text-foreground",
                )}
              >
                <span className="flex w-full min-w-0 items-center gap-1.5 text-xs font-bold">
                  {item.color && <Swatch color={item.color} />}
                  <span className="truncate" title={item.name}>
                    {item.name}
                  </span>
                </span>
                <span className="text-xs">{item.detail}</span>
              </button>
            )}
          </CustomTooltip>
        </li>
      ))}
      {hidden.length > 0 && (
        <li className="flex h-14 min-w-0 shrink-0">
          <DropdownMenu
            noCapture
            ariaLabel="More groups"
            items={hidden.map((item) => ({
              id: item.id,
              type: "item" as const,
              title: item.name,
              badge: item.detail,
              onClick: item.onClick,
            }))}
          >
            {({ getTriggerProps }) => (
              <button
                {...getTriggerProps()}
                type="button"
                className={cn(
                  RAIL_BUTTON,
                  "items-center gap-1 text-xs font-bold",
                )}
              >
                {hidden.length} more
                <DropdownIndicator />
              </button>
            )}
          </DropdownMenu>
        </li>
      )}
    </ul>
  );
}
