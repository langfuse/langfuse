import { describe, expect, it } from "vitest";

import { shouldSkipUnreviewedReferenceEval } from "./unreviewed-reference-eval";

describe("shouldSkipUnreviewedReferenceEval", () => {
  it("skips reference-dependent evals for unreviewed items and leaves unrelated evals runnable", () => {
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: false,
        experimentItemId: "item-1",
        variableMapping: [
          {
            templateVariable: "expected_output",
            selectedColumnId: "experimentItemExpectedOutput",
          },
        ],
      }),
    ).toBe(true);
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: false,
        experimentItemId: "item-1",
        variableMapping: [
          { templateVariable: "output", selectedColumnId: "output" },
        ],
      }),
    ).toBe(false);
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: true,
        experimentItemId: "item-1",
        variableMapping: [
          {
            templateVariable: "expected_output",
            selectedColumnId: "experimentItemExpectedOutput",
          },
        ],
      }),
    ).toBe(false);
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: false,
        experimentItemId: null,
        variableMapping: [
          {
            templateVariable: "expected_output",
            selectedColumnId: "experimentItemExpectedOutput",
          },
        ],
      }),
    ).toBe(false);
  });
});
