import { EVENTS_FIELD_REGISTRY } from "@/src/features/search-bar/lib/fields";

/** A filter output has no separate full-text search channel. */
export const VIEW_FILTER_REGISTRY = {
  ...EVENTS_FIELD_REGISTRY,
  aiFilterPrompt: false,
  allowFreeText: false,
  searchScopes: {},
  searchExamples: ["env:production", "name:Researcher"],
  searchPlaceholder: "Filter connected requests…",
};
