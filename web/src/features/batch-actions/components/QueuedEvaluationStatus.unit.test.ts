import { BatchEvalSourceTable } from "@langfuse/shared";
import { describe, expect, it } from "vitest";

import { formatQueuedEvaluationMessage } from "@/src/features/batch-actions/components/QueuedEvaluationStatus";

describe("formatQueuedEvaluationMessage", () => {
  it("formats exact counts for events/experiments and upper-bound wording for experiment items", () => {
    expect(
      formatQueuedEvaluationMessage({
        itemCount: 300,
        evaluatorCount: 2,
        sourceTable: BatchEvalSourceTable.EXPERIMENT_ITEMS,
        experimentCount: 3,
      }),
    ).toBe("Evaluation queued for up to 300 items across 3 experiments");

    expect(
      formatQueuedEvaluationMessage({
        itemCount: 1,
        evaluatorCount: 1,
        sourceTable: BatchEvalSourceTable.EXPERIMENT_ITEMS,
        experimentCount: 1,
      }),
    ).toBe("Evaluation queued for up to 1 item across 1 experiment");

    expect(
      formatQueuedEvaluationMessage({
        itemCount: 25,
        evaluatorCount: 1,
        sourceTable: BatchEvalSourceTable.EXPERIMENT_ITEMS,
      }),
    ).toBe("Evaluation queued for up to 25 items");

    expect(
      formatQueuedEvaluationMessage({
        itemCount: 2,
        evaluatorCount: 1,
        sourceTable: BatchEvalSourceTable.EXPERIMENTS,
      }),
    ).toBe("Evaluation queued for 2 experiments");

    expect(
      formatQueuedEvaluationMessage({
        itemCount: 1,
        evaluatorCount: 1,
        sourceTable: BatchEvalSourceTable.EVENTS,
      }),
    ).toBe("Evaluation queued for 1 observation");
  });
});
