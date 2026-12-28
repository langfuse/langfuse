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

type SessionTranscriptEvalJob = {
  projectId: string;
  jobExecutionId: string;
  sessionId: string;
  revision: string;
  transcriptS3Path: string;
  evaluatorId: string;
  evaluatorType: EvalTemplateType;
  evaluationRuleId: string;
  delay: number;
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
 * Writes the assignment's pending execution, then adds its queue job. The
 * execution carries no session ID; the job does.
 */
export async function enqueueSessionTranscriptEval(
  reference: SessionTranscriptReference,
  assignment: SessionTranscriptEvalAssignment,
  transcriptS3Path: string,
): Promise<void> {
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
  const job: SessionTranscriptEvalJob = {
    projectId: reference.projectId,
    jobExecutionId,
    sessionId: reference.sessionId,
    revision: reference.revision,
    transcriptS3Path,
    evaluatorId: assignment.evaluatorId,
    evaluatorType: assignment.evaluator.type,
    evaluationRuleId: assignment.evaluationRule.id,
    delay: assignment.evaluationRule.delay ?? 0,
  };
  await prisma.jobExecution.upsert({
    where: { id: job.jobExecutionId, projectId: job.projectId },
    create: {
      id: job.jobExecutionId,
      projectId: job.projectId,
      jobConfigurationId: job.evaluationRuleId,
      jobInputTraceId: null,
      jobInputObservationId: null,
      jobTemplateId: null,
      status: JobExecutionStatus.PENDING,
      startTime: new Date(),
    },
    update: { status: JobExecutionStatus.PENDING },
  });
  await addSessionTranscriptEvalJob(job);
}

async function addSessionTranscriptEvalJob(
  job: SessionTranscriptEvalJob,
): Promise<void> {
  const shardingKey = `${job.projectId}-${job.jobExecutionId}`;
  const payload = {
    type: "session-transcript" as const,
    projectId: job.projectId,
    jobExecutionId: job.jobExecutionId,
    sessionId: job.sessionId,
    revision: job.revision,
    transcriptS3Path: job.transcriptS3Path,
    evaluatorId: job.evaluatorId,
    evaluationRuleId: job.evaluationRuleId,
  };
  const options = { delay: job.delay, jobId: job.jobExecutionId };

  if (job.evaluatorType === EvalTemplateTypeEnum.CODE) {
    const queue = CodeEvalExecutionQueue.getInstance({ shardingKey });
    if (!queue) throw new Error("CodeEvalExecutionQueue is not initialized");
    await queue.add(
      QueueName.CodeEvalExecution,
      {
        timestamp: new Date(),
        id: job.jobExecutionId,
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
      id: job.jobExecutionId,
      name: QueueJobs.LLMAsJudgeExecution,
      payload,
    },
    options,
  );
}
