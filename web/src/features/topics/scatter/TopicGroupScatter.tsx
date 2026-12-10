import { type ComponentProps, useMemo } from "react";
import { type TopicDisplay } from "../prepare-topic-display";
import { railItems, type RailItem } from "../TopicGroupRail";
import { TopicGroupZoomOut } from "../TopicGroupZoomOut";
import {
  type TopicGroupControls,
  type TopicGroupDisplay,
} from "../topic-groups";
import { ScatterMap } from "./ScatterMap";

type ScatterMapProps = ComponentProps<typeof ScatterMap>;

type TopicGroupScatterProps = Omit<
  ScatterMapProps,
  "topics" | "selectedTopic"
> & {
  /** Remounts the map, and so refits its camera, when the map or the visible groups change. */
  mapKey: string;
  /** All traces in the window; shares are of this. */
  total: number;
  groups: TopicGroupDisplay[];
  unassigned?: TopicDisplay;
  controls: TopicGroupControls;
};

/**
 * One map for every shown group. Zoomed out, each group is one labeled cluster
 * in its color; an open group shows its topics. Collapsed groups are not drawn
 * and wait in a row under the map.
 */
export function TopicGroupScatter({
  mapKey,
  total,
  groups,
  unassigned,
  controls,
  query,
  pickedTopic,
  onSelectTopic,
  matchCounts,
  ...mapProps
}: TopicGroupScatterProps) {
  const open = groups.find((group) => group.id === controls.openGroupId);
  const visible = open
    ? [open]
    : groups.filter((group) => controls.shownGroupIds.has(group.id));
  const visibleKey = JSON.stringify(visible.map((group) => group.id));
  const showUnassigned = !open && controls.showUnassigned;
  const { data, topics } = useMemo(() => {
    const groupOfTopic = new Map(
      groups.flatMap((group) =>
        group.topics.map((topic) => [topic.id, group.id] as const),
      ),
    );
    const visibleIds = new Set(JSON.parse(visibleKey) as string[]);
    const source = query.data;
    if (source?.status !== "ready") return { data: source, topics: [] };
    const points = source.points.flatMap((point) => {
      if (!point.topicId) return showUnassigned ? [point] : [];
      const groupId = groupOfTopic.get(point.topicId);
      if (!groupId || !visibleIds.has(groupId)) return [];
      // Zoomed out, a point belongs to its group's cluster.
      return [open ? point : { ...point, topicId: groupId }];
    });
    return {
      data: { ...source, points },
      topics: open
        ? open.topics
        : groups.filter((group) => visibleIds.has(group.id)),
    };
  }, [query.data, groups, visibleKey, showUnassigned, open]);
  // Zoomed out, a cluster's matches are its topics' matches.
  const groupMatchCounts = useMemo(
    () =>
      matchCounts &&
      new Map(
        groups.map((group) => [
          group.id,
          group.topics.reduce(
            (sum, topic) => sum + (matchCounts.get(topic.id) ?? 0),
            0,
          ),
        ]),
      ),
    [matchCounts, groups],
  );
  const railRow = railItems({
    groups,
    total,
    controls,
    unassigned,
    onSelectTopic,
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ScatterMap
          key={`${mapKey}:${open?.id ?? "all"}:${visibleKey}:${showUnassigned}`}
          {...mapProps}
          query={{ data, error: query.error }}
          topics={topics}
          selectedTopic={null}
          pickedTopic={open ? pickedTopic : null}
          matchCounts={open ? matchCounts : groupMatchCounts}
          onSelectTopic={(id) =>
            !open && id && groups.some((group) => group.id === id)
              ? controls.openGroup(id)
              : onSelectTopic(id)
          }
        />
        {open ? (
          <TopicGroupZoomOut
            groups={groups}
            onShowAll={() => controls.openGroup(null)}
          />
        ) : (
          railRow.length > 0 && <GroupOverlay items={railRow} />
        )}
      </div>
    </div>
  );
}

/** Top left over the map: the groups not drawn. */
function GroupOverlay({ items }: { items: RailItem[] }) {
  return (
    <div className="bg-background/85 absolute top-2 left-2 z-20 flex max-h-[calc(100%-1rem)] w-56 flex-col overflow-y-auto rounded-md border p-1 text-xs shadow-sm backdrop-blur-sm">
      <ul aria-label="Other groups" className="flex flex-col">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={item.onClick}
              className="text-muted-foreground hover:bg-accent hover:text-foreground flex w-full min-w-0 items-center gap-1.5 rounded-sm px-1.5 py-1 text-left"
            >
              {item.color && (
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
              )}
              <span className="text-foreground truncate" title={item.name}>
                {item.name}
              </span>
              <span className="ml-auto shrink-0">{item.detail}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
