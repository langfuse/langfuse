import {
  EvalTargetObject,
  EvalTemplateTypeEnum,
  JobConfigState,
  TRANSCRIPT_EVAL_TYPES,
  type EvalTemplateType,
} from "@langfuse/shared";
import { prisma, JobExecutionStatus } from "@langfuse/shared/src/db";
import {
  CodeEvalExecutionQueue,
  LLMAsJudgeExecutionQueue,
  QueueJobs,
  QueueName,
  createW3CTraceId,
} from "@langfuse/shared/src/server";

export type SessionTranscriptEvalAssignment = {
  id: string;
  evaluatorId: string;
  evaluator: { type: EvalTemplateType };
  evaluationRule: { id: string; delay: number | null };
};

type SessionTranscriptReference = {
  projectId: string;
  sessionId: string;
  revision: string;
};

/** Runnable assignments of the project's active session rules among `ruleIds`. */
export function loadSessionEvalAssignments(
  projectId: string,
  ruleIds: string[],
): Promise<SessionTranscriptEvalAssignment[]> {
  return prisma.evaluationRuleEvaluatorAssignment.findMany({
    where: {
      projectId,
      evaluationRuleId: { in: ruleIds },
      evaluationRule: {
        projectId,
        status: JobConfigState.ACTIVE,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      },
      evaluator: {
        projectId,
        blockedAt: null,
        type: { in: [...TRANSCRIPT_EVAL_TYPES] },
      },
    },
    select: {
      id: true,
      evaluatorId: true,
      evaluator: { select: { type: true } },
      evaluationRule: { select: { id: true, delay: true } },
    },
  });
}

/**
 * Writes one pending execution per assignment, then adds its queue job. The
 * execution carries no session ID; the job does. Every assignment is
 * attempted; any failure is thrown afterwards.
 */
export async function enqueueSessionTranscriptEvals(
  reference: SessionTranscriptReference,
  assignments: SessionTranscriptEvalAssignment[],
  transcriptS3Path: string,
): Promise<void> {
  const attempts = await Promise.allSettled(
    assignments.map(async (assignment) => {
      // A retried or repeated revision maps to the same execution and job.
      const jobExecutionId = createW3CTraceId(
        JSON.stringify([
          "session-transcript-eval",
          assignment.evaluationRule.id,
          assignment.id,
          reference.sessionId,
          reference.revision,
        ]),
      );
      await prisma.jobExecution.upsert({
        where: { id: jobExecutionId, projectId: reference.projectId },
        create: {
          id: jobExecutionId,
          projectId: reference.projectId,
          jobConfigurationId: assignment.evaluationRule.id,
          jobInputTraceId: null,
          jobInputObservationId: null,
          jobTemplateId: null,
          status: JobExecutionStatus.PENDING,
          startTime: new Date(),
        },
        update: { status: JobExecutionStatus.PENDING },
      });
      await addSessionTranscriptEvalJob({
        payload: {
          type: "session-transcript",
          projectId: reference.projectId,
          jobExecutionId,
          sessionId: reference.sessionId,
          revision: reference.revision,
          transcriptS3Path,
          evaluatorId: assignment.evaluatorId,
          evaluationRuleId: assignment.evaluationRule.id,
        },
        evaluatorType: assignment.evaluator.type,
        delay: assignment.evaluationRule.delay ?? 0,
      });
    }),
  );
  const failed = attempts.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
  if (failed.length > 0)
    throw new AggregateError(
      failed,
      `Failed to schedule ${failed.length} of ${attempts.length} session transcript eval assignment(s)`,
    );
}

async function addSessionTranscriptEvalJob({
  payload,
  evaluatorType,
  delay,
}: {
  payload: {
    type: "session-transcript";
    projectId: string;
    jobExecutionId: string;
    sessionId: string;
    revision: string;
    transcriptS3Path: string;
    evaluatorId: string;
    evaluationRuleId: string;
  };
  evaluatorType: EvalTemplateType;
  delay: number;
}): Promise<void> {
  const { projectId, jobExecutionId } = payload;
  const shardingKey = `${projectId}-${jobExecutionId}`;
  const options = { delay, jobId: jobExecutionId };

  if (evaluatorType === EvalTemplateTypeEnum.CODE) {
    const queue = CodeEvalExecutionQueue.getInstance({ shardingKey });
    if (!queue) throw new Error("CodeEvalExecutionQueue is not initialized");
    await queue.add(
      QueueName.CodeEvalExecution,
      {
        timestamp: new Date(),
        id: jobExecutionId,
        name: QueueJobs.CodeEvalExecution,
        payload,
      },
      options,
    );
    return;
  }

  const queue = LLMAsJudgeExecutionQueue.getInstance({ shardingKey });
  if (!queue) throw new Error("LLMAsJudgeExecutionQueue is not initialized");
  await queue.add(
    QueueName.LLMAsJudgeExecution,
    {
      timestamp: new Date(),
      id: jobExecutionId,
      name: QueueJobs.LLMAsJudgeExecution,
      payload,
    },
    options,
  );
}
