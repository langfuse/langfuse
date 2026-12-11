import { type FilterState } from "@langfuse/shared";

const SYSTEM_PRESET_ID_PREFIX = "__langfuse_";

export interface SessionDetailSystemPreset {
  id: string;
  name: string;
  description?: string;
  filters: FilterState;
}

export const SESSION_DETAIL_SYSTEM_PRESETS: SessionDetailSystemPreset[] = [
  {
    id: `${SYSTEM_PRESET_ID_PREFIX}with_io__`,
    name: "All observations with I/O",
    description:
      "Every observation that has input or output — a chat renders as a chat, an agent run shows its tool calls",
    // Expressed as real, renderable filters (the "Has Input" / "Has Output"
    // boolean columns lower to `input != ''` / `output != ''`), so the view
    // shows up in the "Filter observations" UI like any other filter — no
    // hidden view rule. Two AND-joined filters (the flat filter contract can't
    // express a cross-column OR); observations carry both or neither in
    // practice, so this matches the intent of "surface observations with I/O".
    filters: [
      {
        column: "hasInput",
        type: "boolean",
        operator: "=",
        value: true,
      },
      {
        column: "hasOutput",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ] satisfies FilterState,
  },
  {
    id: `${SYSTEM_PRESET_ID_PREFIX}all__`,
    name: "All observations",
    description:
      "Every observation in each trace, including ones without input/output",
    filters: [],
  },
  {
    id: `${SYSTEM_PRESET_ID_PREFIX}first_generation__`,
    name: "First LLM Call per Trace",
    description: "Shows only the first generation in each trace",
    filters: [
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "positionInTrace",
        type: "positionInTrace",
        operator: "=",
        key: "first",
      },
    ] satisfies FilterState,
  },
  {
    id: `${SYSTEM_PRESET_ID_PREFIX}last_generation__`,
    name: "Last LLM Call per Trace",
    description: "Shows only the last generation in each trace",
    filters: [
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "positionInTrace",
        type: "positionInTrace",
        operator: "=",
        key: "last",
      },
    ] satisfies FilterState,
  },
];
