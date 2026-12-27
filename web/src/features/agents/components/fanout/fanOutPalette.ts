export type FanOutColorMode = "candy" | "topics" | "candyTopics";
type Shades = { light: string[]; dark: string[] };

// The design's own colour values; they are not tokens yet.
const CANDY: Shades = {
  light: [
    "#3550D6",
    "#E8854F",
    "#2E9B5B",
    "#B98AE6",
    "#F5C542",
    "#5AA6E8",
    "#7FB35A",
    "#F28DB6",
  ],
  dark: [
    "#4465F4",
    "#FF9C67",
    "#41B26D",
    "#D0A0FE",
    "#FFDF93",
    "#71BCFF",
    "#92CA6B",
    "#FFABCB",
  ],
};
const TOPICS_BARS: Shades = {
  light: ["#7e69c0", "#397dc4", "#aa6a00"],
  dark: ["oklch(0.72 0.13 293)", "oklch(0.72 0.12 252)", "oklch(0.75 0.13 70)"],
};
const CANDY_TOPICS: Shades = {
  light: ["#9F7CE8", "#5A92E8", "#F2A54A"],
  dark: ["#B492FF", "#70A8FE", "#FEC07E"],
};

const TOPICS_BANDS = [
  "var(--category-violet-highlight)",
  "var(--category-blue-highlight)",
  "var(--category-amber-highlight)",
];

export const FAN_OUT_PALETTES: Record<
  FanOutColorMode,
  {
    /** An agent's colour: its identity colour, or its turn when agents are ranked by size. */
    assign: "identity" | "size";
    bars: Shades;
    bands: Shades;
    /** Band opacity at the caller and at the callee. */
    fade: { light: [number, number]; dark: [number, number] };
  }
> = {
  candy: {
    assign: "identity",
    bars: CANDY,
    bands: CANDY,
    fade: { light: [0.6, 0.32], dark: [0.55, 0.3] },
  },
  topics: {
    assign: "size",
    bars: TOPICS_BARS,
    bands: { light: TOPICS_BANDS, dark: TOPICS_BANDS },
    fade: { light: [0.75, 0.45], dark: [0.75, 0.45] },
  },
  candyTopics: {
    assign: "size",
    bars: CANDY_TOPICS,
    bands: CANDY_TOPICS,
    fade: { light: [0.6, 0.32], dark: [0.55, 0.3] },
  },
};

export const FAN_OUT_NEUTRAL = {
  bar: "hsl(var(--border-contrast))",
  band: "hsl(var(--muted-foreground))",
  /** Opacity of a band that leaves the entry bar or touches folded agents. */
  fade: { light: 0.14, dark: 0.16 },
};
