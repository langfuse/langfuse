import { describe, expect, it } from "vitest";

import {
  isClearedExpectedOutput,
  resolveCreateSourceReviewed,
  resolveUpdateSourceReviewed,
} from "./dataset-item-source-reviewed";

describe("dataset item sourceReviewed", () => {
  it("treats deliberate creates as reviewed and cleared references as unreviewed", () => {
    expect(isClearedExpectedOutput("")).toBe(true);
    expect(isClearedExpectedOutput(null)).toBe(true);
    expect(
      resolveCreateSourceReviewed({
        expectedOutput: '"ERROR: request timed out"',
        sourceReviewed: false,
      }),
    ).toBe(false);
    expect(
      resolveCreateSourceReviewed({
        expectedOutput: '"ERROR: request timed out"',
      }),
    ).toBe(true);
    expect(
      resolveCreateSourceReviewed({
        expectedOutput: "",
        sourceReviewed: true,
      }),
    ).toBe(false);
  });

  it("preserves review state across unrelated updates and resets when cleared", () => {
    expect(
      resolveUpdateSourceReviewed({
        existingSourceReviewed: false,
        existingExpectedOutput: "ERROR: request timed out",
        incomingExpectedOutput: undefined,
      }),
    ).toBe(false);
    expect(
      resolveUpdateSourceReviewed({
        existingSourceReviewed: true,
        existingExpectedOutput: "Paris",
        incomingExpectedOutput: "",
      }),
    ).toBe(false);
    expect(
      resolveUpdateSourceReviewed({
        existingSourceReviewed: false,
        existingExpectedOutput: "ERROR: request timed out",
        incomingExpectedOutput: "ERROR: request timed out",
        incomingSourceReviewed: true,
      }),
    ).toBe(true);
  });
});
