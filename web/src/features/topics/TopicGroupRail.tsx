import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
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
      detail: `${value(group.count)} · collapsed`,
      count: group.count,
      counts: counts(group.count),
      color: group.color,
      onClick: () => controls.openGroup(group.id),
    });
  }
  if (unassigned && controls.showUnassigned && onSelectTopic)
    items.push({
      id: unassigned.id,
      name: unassigned.name,
      detail: `${value(unassigned.count)} · shown smaller`,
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

/** Beside the treemap, filling its height by dampened trace counts. */
export function TopicGroupRail({ items }: { items: RailItem[] }) {
  return (
    <ul
      aria-label="Other groups"
      className="flex min-h-0 w-33 shrink-0 flex-col gap-2 py-4 pr-4"
    >
      {items.map((item) => (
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
                  "bg-muted hover:bg-accent text-muted-foreground hover:text-foreground flex min-h-0 w-full flex-col items-start gap-0.5 overflow-hidden rounded-md p-2 text-left",
                  item.selected &&
                    "text-foreground outline-foreground outline-2",
                )}
              >
                <span className="flex w-full min-w-0 items-center gap-1.5 text-xs font-bold">
                  {item.color && (
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                  )}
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
    </ul>
  );
}
