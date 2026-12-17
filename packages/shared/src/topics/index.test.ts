import { describe, expect, it } from "vitest";
import {
  orderByFacetIds,
  resolveBuiltInTopicFacetUpdate,
  sortTopicFacets,
  topicFacetLabels,
  topicLabelColor,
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
  const version = (n: number, changes: string[]) => ({
    version: n,
    prompt: `v${n}`,
    changes,
  });
  const catalog = [
    {
      name: "Issues",
      description: "",
      versions: [
        version(1, []),
        version(2, ["Second change"]),
        version(3, ["Third change"]),
      ],
    },
  ];

  it("offers the newest version with the changes of every version after the stored one", () => {
    expect(
      resolveBuiltInTopicFacetUpdate(
        { id: "issues", name: "Issues", version: 1 },
        catalog,
      ),
    ).toEqual({
      facetId: "issues",
      name: "Issues",
      currentVersion: 1,
      latestVersion: 3,
      changes: ["Second change", "Third change"],
    });
  });

  it("offers built-in versions with labels only while facet labels are enabled", () => {
    const sentiment = { id: "sentiment", name: "Sentiment", version: 1 };
    expect(resolveBuiltInTopicFacetUpdate(sentiment)).toBeNull();
    topicFacetLabels.enabled = true;
    try {
      expect(resolveBuiltInTopicFacetUpdate(sentiment)).toMatchObject({
        latestVersion: 2,
      });
    } finally {
      topicFacetLabels.enabled = false;
    }
  });

  it("does not offer an unreleased newer version or its changes", () => {
    const withUnreleased = [
      {
        ...catalog[0],
        versions: [
          ...catalog[0].versions,
          { ...version(4, ["Fourth change"]), released: false },
        ],
      },
    ];
    expect(
      resolveBuiltInTopicFacetUpdate(
        { id: "issues", name: "Issues", version: 3 },
        withUnreleased,
      ),
    ).toBeNull();
    expect(
      resolveBuiltInTopicFacetUpdate(
        { id: "issues", name: "Issues", version: 2 },
        withUnreleased,
      ),
    ).toMatchObject({ latestVersion: 3, changes: ["Third change"] });
  });

  it("reports no update for the newest version", () => {
    expect(
      resolveBuiltInTopicFacetUpdate(
        { id: "issues", name: "Issues", version: 3 },
        catalog,
      ),
    ).toBeNull();
  });
});

describe("topicLabelColor", () => {
  it("gives a label named like an object member no color unless one is picked", () => {
    const display = {
      hiddenLabels: [],
      labelColors: { High: "pink" as const },
    };
    expect(topicLabelColor(display, "High")).toBe("pink");
    expect(topicLabelColor(display, "constructor")).toBeUndefined();
    expect(topicLabelColor(display, "__proto__")).toBeUndefined();
  });
});
