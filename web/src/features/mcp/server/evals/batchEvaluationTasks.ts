/**
 * Batch evaluations as MCP tasks. A task's reference is the batch action that
 * runBatchEvaluation queued; the worker updates its status and counts.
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
    // Partial: some observations failed, the rest were scored.
    case BatchActionStatus.Completed:
    case BatchActionStatus.Partial:
      return {
        ...times,
        status: "completed",
        statusMessage: `Evaluated ${batchAction.processedCount ?? 0} observations, ${batchAction.failedCount ?? 0} failed.`,
        result: {
          content: [{ type: "text", text: JSON.stringify(counts, null, 2) }],
        },
      };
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
            ? `Evaluated ${batchAction.processedCount ?? 0} of ${batchAction.totalCount ?? "?"} observations.`
            : "The batch evaluation is queued.",
      };
  }
}
