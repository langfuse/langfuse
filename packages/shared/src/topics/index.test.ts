import { describe, expect, it } from "vitest";
import {
  BUILT_IN_TOPIC_FACETS,
  orderByFacetIds,
  resolveBuiltInTopicFacetUpdate,
  sortTopicFacets,
} from "./index";

describe("sortTopicFacets", () => {
  it("puts built-in presets in canonical order while preserving other facets' order", () => {
    const facets = [
      { id: "c_first", name: "Intent", isBuiltIn: false },
      { id: "a_issues", name: "Issues", isBuiltIn: true },
      { id: "c_second", name: "Alpha", isBuiltIn: false },
      { id: "b_outcome", name: "Outcome", isBuiltIn: true },
      { id: "d_sentiment", name: "Sentiment", isBuiltIn: true },
      { id: "z_intent", name: "Intent", isBuiltIn: true },
    ];

    expect(sortTopicFacets(facets).map((facet) => facet.id)).toEqual([
      "z_intent",
      "d_sentiment",
      "b_outcome",
      "a_issues",
      "c_first",
      "c_second",
    ]);
  });
});

describe("orderByFacetIds", () => {
  it("orders items to match facets and keeps unknown IDs last", () => {
    const items = ["deleted-1", "issues", "deleted-2", "intent"].map(
      (facetId) => ({ facetId }),
    );
    const facets = [{ id: "intent" }, { id: "sentiment" }, { id: "issues" }];

    expect(orderByFacetIds(items, facets).map((item) => item.facetId)).toEqual([
      "intent",
      "issues",
      "deleted-1",
      "deleted-2",
    ]);
  });
});

describe("resolveBuiltInTopicFacetUpdate", () => {
  const issues = BUILT_IN_TOPIC_FACETS.find(({ name }) => name === "Issues")!;
  const facet = { id: "issues", name: "Issues", builtInVersion: null };

  it("matches an untracked stored prompt and merges the changes of every newer version", () => {
    expect(
      resolveBuiltInTopicFacetUpdate({
        ...facet,
        prompt: `${issues.versions[0].prompt}\n`,
      }),
    ).toEqual({
      facetId: "issues",
      name: "Issues",
      currentVersion: 1,
      latestVersion: 3,
      changes: [...issues.versions[1].changes, ...issues.versions[2].changes],
    });
  });

  it("reports no update for the newest version", () => {
    expect(
      resolveBuiltInTopicFacetUpdate({
        ...facet,
        prompt: "edited",
        builtInVersion: 3,
      }),
    ).toBeNull();
  });
});
