import { describe, expect, it } from "vitest";
import { TOPICS_MAX_FACETS_PER_MAP } from "@langfuse/shared/topics";
import {
  defaultTopicFacetIds,
  resolveTopicFacetId,
} from "./topic-facet-selection";

it("defaults to all facets when they fit and only built-ins for larger libraries", () => {
  const facets = Array.from({ length: TOPICS_MAX_FACETS_PER_MAP }, (_, i) => ({
    id: `custom-${i}`,
    isBuiltIn: false,
  }));
  expect(defaultTopicFacetIds(facets)).toEqual(facets.map(({ id }) => id));
  expect(
    defaultTopicFacetIds([...facets, { id: "intent", isBuiltIn: true }]),
  ).toEqual(["intent"]);
});

describe("resolveTopicFacetId", () => {
  const facets = [{ facetId: "intent" }, { facetId: "issues" }];

  it("retains user intent when refreshed results contain the same facet", () => {
    expect(resolveTopicFacetId(facets, "issues")).toBe("issues");
    expect(
      resolveTopicFacetId(
        facets.map((facet) => ({ ...facet })),
        "issues",
      ),
    ).toBe("issues");
  });

  it("uses the first available facet when no choice exists or a choice disappears", () => {
    expect(resolveTopicFacetId(facets, undefined)).toBe("intent");
    expect(resolveTopicFacetId([{ facetId: "intent" }], "issues")).toBe(
      "intent",
    );
    expect(resolveTopicFacetId([], "issues")).toBeUndefined();
  });
});
