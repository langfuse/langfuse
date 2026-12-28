import { type TopicLabelColor } from "@langfuse/shared/topics";

/** Canvas colors: the six category hues of styles/globals.css at oklch(0.58 0.13 h). */
const COLORS = [
  { color: "#7e69c0" },
  { color: "#397dc4" },
  { color: "#00918b" },
  { color: "#578b35" },
  { color: "#aa6a00" },
  { color: "#b25785" },
] as const;

export const topicColor = (index: number) =>
  index < 0 ? "#94a3b8" : COLORS[index % COLORS.length].color;

const TREEMAP_HUES = [
  {
    big: "bg-category-violet-highlight/35",
    small: "bg-category-violet-highlight/35",
    active: "bg-category-violet-highlight",
    hover: "hover:bg-category-violet-highlight",
  },
  {
    big: "bg-category-blue-highlight/35",
    small: "bg-category-blue-highlight/35",
    active: "bg-category-blue-highlight",
    hover: "hover:bg-category-blue-highlight",
  },
  {
    big: "bg-category-amber-highlight/35",
    small: "bg-category-amber-highlight/35",
    active: "bg-category-amber-highlight",
    hover: "hover:bg-category-amber-highlight",
  },
] as const;

/** The treemap's hues by token name, in the order of TREEMAP_HUES. */
export const TREEMAP_COLORS = [
  "violet",
  "blue",
  "amber",
] as const satisfies readonly TopicLabelColor[];

/** Each run of three starts one hue later, so stacked columns do not repeat the same order. */
export const treemapHueIndex = (rank: number) => {
  const index = Math.max(0, rank);
  const { length } = TREEMAP_COLORS;
  return (index + Math.floor(index / length)) % length;
};

export const treemapTileClasses = (rank: number, big: boolean) => {
  const hue = TREEMAP_HUES[treemapHueIndex(rank)];
  return {
    tile: big ? hue.big : hue.small,
    active: hue.active,
    hover: hue.hover,
  };
};

export const treemapSwatchColor = (rank: number) =>
  `var(--category-${TREEMAP_COLORS[treemapHueIndex(rank)]}-highlight)`;

/** The scatter extends the treemap's three hues to eight category hues. */
const SCATTER_HUES = [
  "violet",
  "blue",
  "amber",
  "pink",
  "green",
  "teal",
  "peach",
  "olive",
];

export const scatterSwatchColor = (rank: number) =>
  `var(--category-${SCATTER_HUES[Math.max(0, rank) % SCATTER_HUES.length]}-highlight)`;

const groupHue = <Hue extends TopicLabelColor>(
  badge: Hue,
  classes: {
    big: string;
    small: string;
    active: string;
    hover: string;
    frame: string;
  },
) => ({ badge, ...classes });

/** Topic groups take the category hues that a Badge also offers, so a group's badge matches its tiles. */
const GROUP_HUES = {
  violet: groupHue("violet", {
    big: "bg-category-violet-highlight/35",
    small: "bg-category-violet-highlight/35",
    active: "bg-category-violet-highlight",
    hover: "hover:bg-category-violet-highlight",
    frame: "border-category-violet-highlight",
  }),
  blue: groupHue("blue", {
    big: "bg-category-blue-highlight/35",
    small: "bg-category-blue-highlight/35",
    active: "bg-category-blue-highlight",
    hover: "hover:bg-category-blue-highlight",
    frame: "border-category-blue-highlight",
  }),
  amber: groupHue("amber", {
    big: "bg-category-amber-highlight/35",
    small: "bg-category-amber-highlight/35",
    active: "bg-category-amber-highlight",
    hover: "hover:bg-category-amber-highlight",
    frame: "border-category-amber-highlight",
  }),
  pink: groupHue("pink", {
    big: "bg-category-pink-highlight/35",
    small: "bg-category-pink-highlight/35",
    active: "bg-category-pink-highlight",
    hover: "hover:bg-category-pink-highlight",
    frame: "border-category-pink-highlight",
  }),
  green: groupHue("green", {
    big: "bg-category-green-highlight/35",
    small: "bg-category-green-highlight/35",
    active: "bg-category-green-highlight",
    hover: "hover:bg-category-green-highlight",
    frame: "border-category-green-highlight",
  }),
  teal: groupHue("teal", {
    big: "bg-category-teal-highlight/35",
    small: "bg-category-teal-highlight/35",
    active: "bg-category-teal-highlight",
    hover: "hover:bg-category-teal-highlight",
    frame: "border-category-teal-highlight",
  }),
};

export function groupColors(color: TopicLabelColor) {
  const hue = GROUP_HUES[color];
  return {
    swatch: `var(--category-${hue.badge}-highlight)`,
    badge: hue.badge,
    frame: hue.frame,
    tiles: {
      small: { tile: hue.small, active: hue.active, hover: hue.hover },
      big: { tile: hue.big, active: hue.active, hover: hue.hover },
    },
  };
}

/** Topic chip color for a treemap rank; grey when the topic is not in the current results. */
export const treemapBadgeColor = (rank: number) =>
  rank < 0 ? ("filled" as const) : TREEMAP_COLORS[treemapHueIndex(rank)];

/** Grey tile for traces without a topic. */
export const unassignedTileClasses = {
  tile: "bg-category-neutral-tint",
  active: "bg-category-neutral-highlight",
  hover: "hover:bg-category-neutral-highlight",
};

export const UNASSIGNED_SWATCH_COLOR = "var(--category-neutral-highlight)";
