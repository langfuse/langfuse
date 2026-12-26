import { JobConfigState, JobExecutionStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { deriveEvaluatorDisplayStateFromExecutionCounts } from "./evalConfigBlocking";

describe("existing-data evaluator display status", () => {
  const completed = { status: JobExecutionStatus.COMPLETED, count: 2 };
  const delayed = { status: JobExecutionStatus.DELAYED, count: 1 };

  it.each([
    ["only delayed", [delayed], JobConfigState.ACTIVE],
    ["delayed and completed", [completed, delayed], JobConfigState.ACTIVE],
    ["only completed", [completed], "FINISHED"],
  ] as const)("handles %s executions", (_, executionCounts, expected) => {
    expect(
      deriveEvaluatorDisplayStateFromExecutionCounts({
        status: JobConfigState.ACTIVE,
        timeScope: ["EXISTING"],
        executionCounts: [...executionCounts],
      }),
    ).toBe(expected);
  });
});
