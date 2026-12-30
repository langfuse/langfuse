/**
 * Batch evaluations as MCP tasks. A task's reference is the batch action that
 * runBatchEvaluation queued. The worker finishes a batch action once it has
 * scheduled an evaluator job per observation, and nothing records when those
 * jobs finish, so the task completes when scheduling does and says so.
 */

import {
  ActionId,
  BatchActionStatus,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import type { McpTaskKind, McpTaskState } from "../../core/tasks";

export const batchEvaluationTaskKind: McpTaskKind = {
  name: "batcheval",
  action: "evaluationRule:read",
  ttlMs: 7 * 24 * 60 * 60 * 1_000,
  pollIntervalMs: 10_000,
  get: async (context, batchActionId) => {
    const batchAction = await prisma.batchAction.findFirst({
      where: {
        id: batchActionId,
        projectId: context.projectId,
        actionType: ActionId.ObservationBatchEvaluation,
      },
      select: {
        id: true,
        status: true,
        totalCount: true,
        processedCount: true,
        failedCount: true,
        log: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!batchAction) {
      throw new LangfuseNotFoundError("Batch evaluation not found.");
    }
    return toTaskState(batchAction);
  },
  cancel: async () => {
    throw new InvalidRequestError("A batch evaluation cannot be stopped.");
  },
};

function toTaskState(batchAction: {
  id: string;
  status: string;
  totalCount: number | null;
  processedCount: number | null;
  failedCount: number | null;
  log: string | null;
  createdAt: Date;
  updatedAt: Date;
}): McpTaskState {
  const times = {
    createdAt: batchAction.createdAt,
    lastUpdatedAt: batchAction.updatedAt,
  };
  const counts = {
    batchActionId: batchAction.id,
    status: batchAction.status,
    totalCount: batchAction.totalCount,
    processedCount: batchAction.processedCount,
    failedCount: batchAction.failedCount,
  };
  switch (batchAction.status) {
    // Partial: some observations could not be scheduled, the rest were.
    case BatchActionStatus.Completed:
    case BatchActionStatus.Partial: {
      const failed = batchAction.failedCount ?? 0;
      const statusMessage = [
        `Scheduled evaluator jobs for ${batchAction.processedCount ?? 0} observations${failed > 0 ? `; ${failed} could not be scheduled` : ""}.`,
        `Scores are written as each job finishes and carry batch_action_id ${batchAction.id} in their metadata.`,
      ].join(" ");
      return {
        ...times,
        status: "completed",
        statusMessage,
        result: {
          content: [
            { type: "text", text: statusMessage },
            { type: "text", text: JSON.stringify(counts, null, 2) },
          ],
        },
      };
    }
    case BatchActionStatus.Failed: {
      const error = batchAction.log ?? "The batch evaluation failed.";
      return { ...times, status: "failed", statusMessage: error, error };
    }
    default:
      return {
        ...times,
        status: "working",
        statusMessage:
          batchAction.status === BatchActionStatus.Processing
            ? `Scheduling evaluator jobs: ${batchAction.processedCount ?? 0} of ${batchAction.totalCount ?? "?"} observations.`
            : "The batch evaluation is queued.",
      };
  }
}
