import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TOPICS_MAX_FACETS_PER_MAP } from "@langfuse/shared/topics";
import { TopicSliceFields } from "./TopicSliceFields";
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

it("allows restoring a saved facet at capacity only if the entire draft still belongs to the map", () => {
  const savedIds = Array.from(
    { length: TOPICS_MAX_FACETS_PER_MAP + 1 },
    (_, i) => `facet-${i}`,
  );
  const checklist = (selectedIds: string[]) =>
    createElement(TopicSliceFields.Facets, {
      facets: [...savedIds, "new"].map((id) => ({
        id,
        name: id,
        description: "",
      })),
      selectedIds,
      savedIds,
      onChange: () => {},
    });
  const view = render(checklist(savedIds.slice(1)));
  const disabled = (name: string) =>
    view.getByRole("checkbox", { name }).hasAttribute("disabled");
  expect(disabled(savedIds[0])).toBe(false);
  expect(disabled("new")).toBe(true);
  view.rerender(checklist([...savedIds.slice(2), "new"]));
  expect(disabled(savedIds[0])).toBe(true);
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
