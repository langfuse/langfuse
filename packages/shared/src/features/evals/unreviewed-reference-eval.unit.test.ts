import { describe, expect, it } from "vitest";

import {
  mappingUsesExpectedOutput,
  resolveUnreviewedReferenceEvalSkip,
  shouldSkipUnreviewedReferenceEval,
} from "./unreviewed-reference-eval";

const expectedOutputMapping = [
  {
    templateVariable: "expected_output",
    selectedColumnId: "experimentItemExpectedOutput",
  },
];
const outputOnlyMapping = [
  { templateVariable: "output", selectedColumnId: "output" },
];

describe("shouldSkipUnreviewedReferenceEval", () => {
  it("skips reference-dependent evals for unreviewed items and leaves unrelated evals runnable", () => {
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: false,
        experimentItemId: "item-1",
        variableMapping: expectedOutputMapping,
      }),
    ).toBe(true);
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: false,
        experimentItemId: "item-1",
        variableMapping: outputOnlyMapping,
      }),
    ).toBe(false);
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: true,
        experimentItemId: "item-1",
        variableMapping: expectedOutputMapping,
      }),
    ).toBe(false);
    expect(
      shouldSkipUnreviewedReferenceEval({
        sourceReviewed: false,
        experimentItemId: null,
        variableMapping: expectedOutputMapping,
      }),
    ).toBe(false);
  });
});

describe("resolveUnreviewedReferenceEvalSkip", () => {
  it("uses the scored snapshot review state after later item edits", () => {
    expect(
      resolveUnreviewedReferenceEvalSkip({
        experimentItemId: "item-1",
        experimentItemVersion: "2026-12-31T12:00:00.000Z",
        variableMapping: expectedOutputMapping,
        snapshot: { sourceReviewed: false },
      }),
    ).toBe(true);
    expect(
      resolveUnreviewedReferenceEvalSkip({
        experimentItemId: "item-1",
        experimentItemVersion: "2026-12-31T12:00:00.000Z",
        variableMapping: expectedOutputMapping,
        snapshot: { sourceReviewed: true },
      }),
    ).toBe(false);
  });

  it("does not score a missing versioned snapshot", () => {
    expect(
      resolveUnreviewedReferenceEvalSkip({
        experimentItemId: "item-1",
        experimentItemVersion: "2026-12-31T12:00:00.000Z",
        variableMapping: expectedOutputMapping,
        snapshot: null,
      }),
    ).toBe(true);
  });

  it("keeps legacy unversioned lookup behavior and skips unrelated mappings without a snapshot", () => {
    expect(
      resolveUnreviewedReferenceEvalSkip({
        experimentItemId: "item-1",
        experimentItemVersion: null,
        variableMapping: expectedOutputMapping,
        snapshot: { sourceReviewed: false },
      }),
    ).toBe(true);
    expect(
      resolveUnreviewedReferenceEvalSkip({
        experimentItemId: "item-1",
        experimentItemVersion: null,
        variableMapping: expectedOutputMapping,
        snapshot: null,
      }),
    ).toBe(false);
    expect(mappingUsesExpectedOutput(outputOnlyMapping)).toBe(false);
    expect(
      resolveUnreviewedReferenceEvalSkip({
        experimentItemId: "item-1",
        experimentItemVersion: "2026-12-31T12:00:00.000Z",
        variableMapping: outputOnlyMapping,
        snapshot: null,
      }),
    ).toBe(false);
  });
});
