import { expect, it } from "vitest";
import { highlightTextWithComments } from "./highlightText";

it("keeps the search match visible and the original comment on both sides", () => {
  expect(
    highlightTextWithComments("blue green red", 5, 10, [
      { start: 0, end: 14, preview: "note" },
      { start: 5, end: 14, preview: "overlapping note" },
    ]),
  ).toEqual([
    { text: "blue ", type: "comment", preview: "note" },
    { text: "green", type: "search" },
    { text: " red", type: "comment", preview: "note" },
  ]);
});
