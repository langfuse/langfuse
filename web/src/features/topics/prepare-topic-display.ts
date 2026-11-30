import { primaryTopicLabel } from "@langfuse/shared/topics";
import {
  type Facet,
  type FacetTopic,
  orderedFacetTopics,
} from "./facet-topics";
import {
  topicColor,
  treemapSwatchColor,
  treemapTileClasses,
  UNASSIGNED_SWATCH_COLOR,
  unassignedTileClasses,
} from "./topic-map-colors";

export const UNASSIGNED_TOPIC_ID = "__unassigned";

export type TopicLabelBadgeColor =
  | "error"
  | "success"
  | "warning"
  | "filled"
  | "violet"
  | "blue"
  | "teal"
  | "green"
  | "amber"
  | "pink";

const SEMANTIC_LABEL_COLORS: Record<string, TopicLabelBadgeColor> = {
  negative: "error",
  "not supported": "error",
  "not completed": "error",
  high: "error",
  positive: "success",
  completed: "success",
  low: "success",
  mixed: "warning",
  partial: "warning",
  "needs input": "warning",
  medium: "warning",
  neutral: "filled",
  unconfirmed: "filled",
};

const CATEGORY_CYCLE_COLORS: readonly TopicLabelBadgeColor[] = [
  "blue",
  "violet",
  "teal",
  "amber",
  "pink",
  "green",
];

/** Semantic or deterministic category badge color for a facet label. */
export function topicLabelBadgeColor(
  label: string,
  categories?: readonly string[],
): TopicLabelBadgeColor {
  const semantic = SEMANTIC_LABEL_COLORS[label.trim().toLowerCase()];
  if (semantic) return semantic;
  const index = categories?.indexOf(label) ?? -1;
  if (index >= 0) {
    return CATEGORY_CYCLE_COLORS[index % CATEGORY_CYCLE_COLORS.length];
  }
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) % 2_147_483_647;
  }
  return CATEGORY_CYCLE_COLORS[Math.abs(hash) % CATEGORY_CYCLE_COLORS.length];
}

/** Categories shown on initial load before the user toggles any filter pills. */
export function defaultVisibleTopicLabels(
  facet: Pick<Facet, "labelDefinition">,
): string[] {
  const categories = facet.labelDefinition?.categories ?? [];
  if (categories.length === 0) return [];
  const hidden = new Set(facet.labelDefinition?.defaultHidden ?? []);
  const visible = categories.filter((category) => !hidden.has(category));
  return visible.length > 0 ? visible : [...categories];
}

type TileColors = { tile: string; active: string; hover: string };

export type TopicDisplay = Pick<
  FacetTopic,
  "id" | "name" | "description" | "count" | "labels"
> & {
  color: string;
  tiles: {
    small: TileColors;
    big: TileColors;
  };
};

/** Topic identity, counts, and colors shared by the list and treemap renderers. */
export function prepareTopicDisplay(facet: Facet, view: "treemap" | "map") {
  const mapIndices = new Map(
    orderedFacetTopics(facet).map((topic, index) => [topic.id, index]),
  );
  const topics: TopicDisplay[] = facet.topics.map(
    ({ id, name, description, count, labels }, index) => ({
      id,
      name,
      description,
      count,
      labels,
      color:
        view === "treemap"
          ? treemapSwatchColor(index)
          : topicColor(mapIndices.get(id) ?? -1),
      tiles: {
        small: treemapTileClasses(index, false),
        big: treemapTileClasses(index, true),
      },
    }),
  );
  const unassignedCount = Math.max(
    0,
    facet.counts.total - facet.counts.assigned,
  );
  if (unassignedCount > 0) {
    topics.push({
      id: UNASSIGNED_TOPIC_ID,
      name: "Unassigned",
      description:
        "Traces without a topic, including outliers and summaries awaiting classification.",
      count: unassignedCount,
      labels: [],
      color: UNASSIGNED_SWATCH_COLOR,
      tiles: { small: unassignedTileClasses, big: unassignedTileClasses },
    });
  }
  return { topics, total: facet.counts.total };
}

/** Filters a labeled facet's topics and totals to the currently active categories. */
export function facetForVisibleLabels(
  facet: Facet,
  visibleLabels: readonly string[] | undefined,
): Facet {
  const categories = facet.labelDefinition?.categories ?? [];
  if (categories.length === 0 || visibleLabels === undefined) return facet;
  if (
    visibleLabels.length === categories.length &&
    categories.every((category) => visibleLabels.includes(category))
  ) {
    return facet;
  }
  const active = new Set(visibleLabels);
  const hasLabeledTopics = facet.topics.some(
    (topic) => topic.labels.length > 0,
  );
  if (active.size === 0) {
    return {
      ...facet,
      topics: [],
      usableCount: 0,
      counts: {
        ...facet.counts,
        total: 0,
        assigned: 0,
        outlier: 0,
      },
      map: facet.map ? { ...facet.map, topics: [] } : null,
    };
  }
  const topics = hasLabeledTopics
    ? facet.topics.filter((topic) => {
        const label = primaryTopicLabel(topic.labels);
        return label === null || active.has(label);
      })
    : facet.topics;
  const assigned = topics.reduce((sum, topic) => sum + topic.count, 0);
  const labelCountTotal = (facet.labelCounts ?? [])
    .filter((entry) => active.has(entry.label))
    .reduce((sum, entry) => sum + entry.count, 0);
  const total =
    labelCountTotal > 0 ? Math.max(assigned, labelCountTotal) : assigned;
  const mapTopics =
    facet.map && hasLabeledTopics
      ? facet.map.topics.filter((topic) => {
          const label = primaryTopicLabel(topic.labels);
          return label === null || active.has(label);
        })
      : facet.map?.topics;
  return {
    ...facet,
    topics,
    usableCount: total,
    counts: {
      ...facet.counts,
      assigned,
      total,
      outlier: Math.max(0, total - assigned),
    },
    map:
      facet.map && mapTopics ? { ...facet.map, topics: mapTopics } : facet.map,
  };
}

/** Keeps scatter map points matching the active categories. */
export function mapForVisibleLabels<
  T extends { points: { labels?: string[] }[] },
>(map: T, visibleLabels: readonly string[] | undefined): T {
  if (visibleLabels === undefined) return map;
  if (visibleLabels.length === 0) return { ...map, points: [] };
  const active = new Set(visibleLabels);
  return {
    ...map,
    points: map.points.filter((point) => {
      const label = primaryTopicLabel(point.labels);
      return label === null || active.has(label);
    }),
  };
}

/** Counts only traces in a topic, which removes the Unassigned tile and list entry. */
export function facetWithoutUnassigned(facet: Facet): Facet {
  return {
    ...facet,
    counts: { ...facet.counts, total: facet.counts.assigned },
  };
}

/** Keeps points with a map topic, removing the map's Outliers and awaiting zones. */
export function mapWithoutUnassigned<
  T extends { points: { topicId: string | null }[] },
>(map: T): T {
  return { ...map, points: map.points.filter((point) => point.topicId) };
}
