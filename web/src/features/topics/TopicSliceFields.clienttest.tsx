import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { TOPICS_MAX_FACETS_PER_MAP } from "@langfuse/shared/topics";
import { TopicSliceFields } from "./TopicSliceFields";

it("allows restoring a saved facet at capacity only if the entire draft still belongs to the map", () => {
  const savedIds = Array.from(
    { length: TOPICS_MAX_FACETS_PER_MAP + 1 },
    (_, i) => `facet-${i}`,
  );
  const checklist = (selectedIds: string[]) => (
    <TopicSliceFields.Facets
      facets={[...savedIds, "new"].map((id) => ({
        id,
        name: id,
        description: "",
      }))}
      selectedIds={selectedIds}
      savedIds={savedIds}
      onChange={() => {}}
    />
  );
  const view = render(checklist(savedIds.slice(1)));
  const disabled = (name: string) =>
    view.getByRole("checkbox", { name }).hasAttribute("disabled");
  expect(disabled(savedIds[0])).toBe(false);
  expect(disabled("new")).toBe(true);
  view.rerender(checklist([...savedIds.slice(2), "new"]));
  expect(disabled(savedIds[0])).toBe(true);
});
