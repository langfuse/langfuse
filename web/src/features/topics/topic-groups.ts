import { useState } from "react";
import useLocalStorage from "@/src/components/useLocalStorage";
import useSessionStorage from "@/src/components/useSessionStorage";
import { type Facet } from "./facet-topics";
import { UNGROUPED_ID } from "./topicInputSchemas";
import {
  type TopicDisplay,
  UNASSIGNED_TOPIC_ID,
} from "./prepare-topic-display";
import {
  TOPIC_LABEL_COLORS,
  type TopicLabelColor,
} from "@langfuse/shared/topics";
import {
  groupColors,
  TREEMAP_COLORS,
  treemapHueIndex,
} from "./topic-map-colors";

/** A group of leaf topics: a label of a categorical facet or a generated parent topic. */
export type TopicGroup = {
  id: string;
  name: string;
  description: string;
  kind: "label" | "parent";
  collapsedByDefault: boolean;
  /** The label's picked color; unset takes an automatic one. */
  labelColor?: TopicLabelColor;
};

export type TopicGroupDisplay = Omit<TopicGroup, "kind"> & {
  kind: TopicGroup["kind"] | "other";
  color: string;
  badgeColor: ReturnType<typeof groupColors>["badge"];
  frame: string;
  tiles: TopicDisplay["tiles"];
  count: number;
  /** Leaf topics, largest first, in the group's color. */
  topics: TopicDisplay[];
};

/**
 * The facet's groups with their leaf topics; empty when the facet has none, so
 * every view stays flat. Labels keep their defined order, generated groups go by size.
 */
export function prepareTopicGroups(
  facet: Pick<Facet, "groups" | "topics">,
  topics: readonly TopicDisplay[],
  /** Groups without a picked color cycle three hues on the treemap and all six on the scatter. */
  view: "treemap" | "scatter" = "treemap",
): TopicGroupDisplay[] {
  if (facet.groups.length === 0) return [];
  const known = new Set(facet.groups.map((group) => group.id));
  const groupOf = new Map(
    facet.topics.map((topic) => [
      topic.id,
      topic.groupId && known.has(topic.groupId) ? topic.groupId : UNGROUPED_ID,
    ]),
  );
  const members = (groupId: string) =>
    topics
      .filter(
        (topic) =>
          topic.id !== UNASSIGNED_TOPIC_ID && groupOf.get(topic.id) === groupId,
      )
      .toSorted((a, b) => b.count - a.count);
  const sum = (items: TopicDisplay[]) =>
    items.reduce((total, topic) => total + topic.count, 0);
  // A group with no topics in the window gets no tile.
  const groups = facet.groups
    .map((group) => {
      const leaves = members(group.id);
      return { ...group, leaves, count: sum(leaves) };
    })
    .filter((group) => group.leaves.length > 0);
  const ordered = groups.every((group) => group.kind === "label")
    ? groups
    : groups.toSorted((a, b) => b.count - a.count);
  const other = members(UNGROUPED_ID);
  const all =
    other.length > 0
      ? [
          ...ordered,
          {
            id: UNGROUPED_ID,
            name: "Other topics",
            description: "Topics not placed in a group yet.",
            kind: "other" as const,
            collapsedByDefault: false,
            labelColor: undefined,
            leaves: other,
            count: sum(other),
          },
        ]
      : ordered;
  // Automatic colors skip the picked ones while any other is left.
  const palette: readonly TopicLabelColor[] =
    view === "treemap" ? TREEMAP_COLORS : TOPIC_LABEL_COLORS;
  const picked = new Set(all.map((group) => group.labelColor));
  const unpicked = (colors: readonly TopicLabelColor[]) =>
    colors.filter((color) => !picked.has(color));
  const free = unpicked(palette);
  // Under two free hues, every free label color joins so unpicked groups stay distinct.
  const candidates = free.length >= 2 ? free : unpicked(TOPIC_LABEL_COLORS);
  const automatic = candidates.length > 0 ? candidates : palette;
  // Fewer than three hues alternate: a shifted run would start on the hue the last one ended on.
  const shifted =
    view === "treemap" && automatic.length === TREEMAP_COLORS.length;
  const automaticColor = (index: number) =>
    automatic[shifted ? treemapHueIndex(index) : index % automatic.length];
  let next = 0;
  return all.map(({ leaves, ...group }) => {
    const colors = groupColors(group.labelColor ?? automaticColor(next++));
    return {
      ...group,
      color: colors.swatch,
      badgeColor: colors.badge,
      frame: colors.frame,
      tiles: colors.tiles,
      topics: leaves.map((topic) => ({
        ...topic,
        color: colors.swatch,
        tiles: colors.tiles,
      })),
    };
  });
}

/** The group a leaf topic belongs to, for its badge. */
export function topicGroup(
  groups: readonly TopicGroupDisplay[],
  topicId: string | null | undefined,
) {
  if (!topicId) return undefined;
  return groups.find((group) =>
    group.topics.some((topic) => topic.id === topicId),
  );
}

export type TopicGroupLayout = "groups" | "topics";

/** One user's view of a map's groups; it never changes the facet's shared defaults. */
export type TopicGroupControls = {
  shownGroupIds: ReadonlySet<string>;
  /**
   * The group the scatter zooms into and the treemap selects. Null is none;
   * undefined until the user opens or closes one in this view.
   */
  openGroupId: string | null | undefined;
  layout: TopicGroupLayout;
  /** False lists the topics flat, without their groups. */
  grouped: boolean;
  /** Unassigned drawn on the map; otherwise it waits in the rail. */
  showUnassigned: boolean;
  setGroupShown: (groupId: string, shown: boolean) => void;
  openGroup: (groupId: string | null) => void;
  setLayout: (layout: TopicGroupLayout) => void;
  setGrouped: (grouped: boolean) => void;
  setShowUnassigned: (shown: boolean) => void;
  reset: () => void;
};

type GroupOverrides = Record<string, boolean>;
/** Grouped or flat, stored beside the group switches. */
const GROUPED_KEY = "__grouped";

/** Shown groups: the user's switches, else the facet's defaults. Stale group IDs are ignored. */
function resolveShownGroups(
  groups: readonly Pick<TopicGroupDisplay, "id" | "collapsedByDefault">[],
  overrides: GroupOverrides | undefined,
): Set<string> {
  return new Set(
    groups
      .filter((group) => overrides?.[group.id] ?? !group.collapsedByDefault)
      .map((group) => group.id),
  );
}

/**
 * Group switches live for the session, per map and facet: group IDs change
 * with refits, and lasting defaults belong to the facet. Grouped or flat is
 * stored with them; the treemap layout is a lasting preference.
 */
export function useTopicGroupView({
  projectId,
  mapKey,
  facetId,
  view,
  groups,
}: {
  projectId: string;
  /** The map and facet the switches belong to. */
  mapKey: string;
  facetId: string;
  /** The results view the open group belongs to; each view has its own. */
  view: string;
  groups: readonly TopicGroupDisplay[];
}): TopicGroupControls & {
  /** Hidden groups of any facet of the map, for views that show several. */
  hiddenGroupIdsOf: (facet: Pick<Facet, "facetId" | "groups">) => string[];
} {
  const viewKey = `${mapKey}:${facetId}`;
  const [stored, setStored] = useSessionStorage<Record<string, GroupOverrides>>(
    `topics-groups:${projectId}`,
    {},
  );
  const [layout, setLayout] = useLocalStorage<TopicGroupLayout>(
    "topicsTreemapGroupLayout",
    "groups",
  );
  // Each view keeps its own open group; switching map or facet forgets them all.
  const [open, setOpen] = useState<{
    key: string;
    byView: Record<string, string | null>;
  }>({ key: viewKey, byView: {} });
  const openByView = open.key === viewKey ? open.byView : {};
  const overrides = stored[viewKey];
  const shownGroupIds = resolveShownGroups(groups, overrides);
  const grouped = overrides?.[GROUPED_KEY] ?? true;
  const opened: string | null | undefined = openByView[view];
  const openGroupId =
    opened === null || groups.some((group) => group.id === opened)
      ? opened
      : undefined;
  function openGroup(groupId: string | null) {
    // Opening a collapsed group leaves it collapsed.
    setOpen({ key: viewKey, byView: { ...openByView, [view]: groupId } });
  }
  function forgetOpenGroups() {
    setOpen({ key: viewKey, byView: {} });
  }
  function setGroupShown(groupId: string, shown: boolean) {
    setStored((current) => ({
      ...current,
      [viewKey]: { ...current[viewKey], [groupId]: shown },
    }));
    // Hiding a group closes it in every view.
    if (!shown && Object.values(openByView).includes(groupId))
      setOpen({
        key: viewKey,
        byView: Object.fromEntries(
          Object.entries(openByView).map(([openView, id]) => [
            openView,
            id === groupId ? null : id,
          ]),
        ),
      });
  }
  function reset() {
    setStored((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([key]) => key !== viewKey),
      ),
    );
    forgetOpenGroups();
  }
  function hiddenGroupIdsOf(facet: Pick<Facet, "facetId" | "groups">) {
    // During a rolling deploy an older server sends no groups.
    if ((facet.groups?.length ?? 0) === 0) return [];
    const all = [
      ...facet.groups,
      { id: UNGROUPED_ID, collapsedByDefault: false },
    ];
    const shown = resolveShownGroups(all, stored[`${mapKey}:${facet.facetId}`]);
    return all.flatMap(({ id }) => (shown.has(id) ? [] : [id]));
  }
  return {
    hiddenGroupIdsOf,
    shownGroupIds,
    openGroupId,
    layout: layout === "topics" ? "topics" : "groups",
    grouped,
    // Grouped, Unassigned waits in the rail; flat has no rail, so it starts on the map.
    showUnassigned: overrides?.[UNASSIGNED_TOPIC_ID] ?? !grouped,
    setGroupShown,
    openGroup,
    setLayout,
    setGrouped: (next) => {
      setGroupShown(GROUPED_KEY, next);
      if (!next) forgetOpenGroups();
    },
    setShowUnassigned: (shown) => setGroupShown(UNASSIGNED_TOPIC_ID, shown),
    reset,
  };
}
