import {
  EvalTemplateType,
  JobExecutionStatus,
  prisma,
} from "@langfuse/shared/src/db";
import {
  CodeEvalExecutionQueue,
  LLMAsJudgeExecutionQueue,
  QueueJobs,
  QueueName,
  safeBlobFilenameStem,
  safeBlobKeySegment,
} from "@langfuse/shared/src/server";
import { env } from "../../../env";
import { getEvalS3StorageClient } from "../s3StorageClient";
import { type ObservationEvalSchedulerDeps } from "./types";

/**
 * Creates production dependencies for the observation eval scheduler.
 * Wires up real implementations for Prisma, S3, and BullMQ.
 */
export function createObservationEvalSchedulerDeps(): ObservationEvalSchedulerDeps {
  return {
    upsertJobExecution: async (params) => {
      const {
        id,
        projectId,
        jobConfigurationId,
        jobInputTraceId,
        jobInputObservationId,
        jobTemplateId,
        status,
      } = params;

      // Insert-only create so a duplicate delivery can tell a brand-new row
      // from one an earlier enqueue already owns.
      const { count } = await prisma.jobExecution.createMany({
        data: [
          {
            id,
            projectId,
            jobConfigurationId,
            jobInputTraceId,
            jobInputObservationId,
            jobTemplateId,
            status,
            startTime: new Date(),
          },
        ],
        skipDuplicates: true,
      });

      if (count === 0) {
        await prisma.jobExecution.update({
          where: {
            id,
            projectId,
          },
          data: {
            status,
          },
        });
        return { id, created: false };
      }

      return { id, created: true };
    },

    uploadObservationToS3: async (params) => {
      // traceId is a directory segment; observationId is a filename stem
      // (`.json` reserved out of the budget). Both come from user-supplied
      // ids and must be sanitized so the resulting key never overflows
      // NAME_MAX or contains path-breaking characters.
      const safeTraceId = safeBlobKeySegment(params.traceId);
      const safeObservationId = safeBlobFilenameStem(
        params.observationId,
        ".json",
      );
      const path = `${env.LANGFUSE_S3_EVENT_UPLOAD_PREFIX}evals/${params.projectId}/traces/${safeTraceId}/observations/${safeObservationId}.json`;
      const s3Client = getEvalS3StorageClient();

      await s3Client.uploadJson(path, params.data);

      return path;
    },

    enqueueEvalJob: async (params) => {
      const shardingKey = `${params.projectId}-${params.jobExecutionId}`;
      const payload = {
        type: "observation" as const,
        projectId: params.projectId,
        jobExecutionId: params.jobExecutionId,
        observationS3Path: params.observationS3Path,
        ...(params.executionMode
          ? { executionMode: params.executionMode }
          : {}),
        ...(params.evaluatorId ? { evaluatorId: params.evaluatorId } : {}),
        ...(params.evaluationRuleId
          ? { evaluationRuleId: params.evaluationRuleId }
          : {}),
        ...(params.variableMapping != null
          ? { variableMapping: params.variableMapping }
          : {}),
        ...(params.batchActionId
          ? { batchActionId: params.batchActionId }
          : {}),
      };

      if (params.evalTemplateType === EvalTemplateType.CODE) {
        const queue = CodeEvalExecutionQueue.getInstance({ shardingKey });
        if (!queue) {
          throw new Error("CodeEvalExecutionQueue is not initialized");
        }

        await queue.add(
          QueueName.CodeEvalExecution,
          {
            name: QueueJobs.CodeEvalExecution,
            id: params.jobExecutionId,
            timestamp: new Date(),
            payload,
          },
          { delay: params.delay },
        );
        return;
      }

      if (
        params.evalTemplateType !== EvalTemplateType.LLM_AS_JUDGE &&
        params.evalTemplateType !== EvalTemplateType.DECISION_MODEL
      ) {
        throw new Error("Evaluator type cannot use observation eval queues");
      }

      const queue = LLMAsJudgeExecutionQueue.getInstance({ shardingKey });
      if (!queue) {
        throw new Error("LLMAsJudgeExecutionQueue is not initialized");
      }

      await queue.add(
        QueueName.LLMAsJudgeExecution,
        {
          name: QueueJobs.LLMAsJudgeExecution,
          id: params.jobExecutionId,
          timestamp: new Date(),
          payload,
        },
        { delay: params.delay },
      );
    },

    deletePendingJobExecution: async ({ id, projectId }) => {
      await prisma.jobExecution.deleteMany({
        where: {
          id,
          projectId,
          status: JobExecutionStatus.PENDING,
        },
      });
    },
  };
}
