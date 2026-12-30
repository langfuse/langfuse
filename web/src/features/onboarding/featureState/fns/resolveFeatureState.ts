import type { FeatureEntry, FeatureFacts, FeatureState } from "../types";

/** resolveFeatureState picks what a feature page shows: its table, what it is missing, or the feature it needs first. */
export function resolveFeatureState(
  entry: Pick<FeatureEntry, "requires" | "missing">,
  facts: FeatureFacts,
): FeatureState {
  switch (facts.status) {
    case "loading":
      return { name: "loading" };
    case "error":
      return { name: "error" };
    case "known":
      if (facts.isSetUp) return { name: "ready" };
      if (!facts.hasTraces) {
        return {
          name: "requiresFeature",
          requires: entry.requires,
          isFromSession: facts.isFromSession,
        };
      }
      return { name: "missingData", missing: entry.missing };
  }
}
