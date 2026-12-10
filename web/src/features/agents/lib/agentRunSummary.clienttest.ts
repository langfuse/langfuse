// @vitest-environment node
import { expect, it } from "vitest";
import { summarizeAgentRuns } from "./agentRunSummary";

it("uses recorded starts or one fallback per named trace, never both", () => {
  expect(
    summarizeAgentRuns(
      { totalCount: 12, uniqueTraceCount: 2 },
      { totalCount: 2, uniqueTraceCount: 1 },
    ),
  ).toEqual({
    total: 3,
    recordedStarts: 2,
    inferredRuns: 1,
    approximate: true,
  });
  expect(
    summarizeAgentRuns(
      { totalCount: 10, uniqueTraceCount: 1 },
      { totalCount: 0, uniqueTraceCount: 0 },
    ).total,
  ).toBe(1);
  expect(
    summarizeAgentRuns(
      { totalCount: 4, uniqueTraceCount: 1 },
      { totalCount: 2, uniqueTraceCount: 1 },
    ).total,
  ).toBe(2);
});
