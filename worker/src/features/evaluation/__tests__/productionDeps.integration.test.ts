import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  onTestFinished,
  vi,
} from "vitest";
import { Queue, UnrecoverableError, Worker } from "bullmq";
import { randomUUID } from "crypto";
import Decimal from "decimal.js";
import {
  buildEvalScoreBucketPrefix,
  CodeEvalExecutionQueue,
  createNewRedisInstance,
  createOrgProjectAndApiKey,
  getQueuePrefix,
  LLMAsJudgeExecutionQueue,
  QueueName,
  redisQueueRetryOptions,
  StorageService,
  StorageServiceFactory,
  storageKeys,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { EvalTargetObject, EvalTemplateType } from "@langfuse/shared";
import { env } from "../../../env";
import { createObservationEvalSchedulerDeps } from "../observationEval/createSchedulerDeps";
import { scheduleObservationEvals } from "../observationEval/scheduleObservationEvals";
import type { EvaluationRuleWithAssignments } from "../observationEval/types";
import { createTestObservation } from "../observationEval/__tests__/fixtures";
import { llmAsJudgeExecutionQueueProcessorBuilder } from "../../../queues/evalQueue";
import { createProductionEvalExecutionDeps } from "../evalExecutionDeps";
import { JobExecutionStatus } from "@prisma/client";

type ObservationQueueName =
  | QueueName.CodeEvalExecution
  | QueueName.LLMAsJudgeExecution;

function createIsolatedObservationQueue<T extends ObservationQueueName>(
  queueName: T,
) {
  const name = `${queueName}-${randomUUID()}`;
  const redis = createNewRedisInstance({
    enableOfflineQueue: false,
    ...redisQueueRetryOptions,
  });
  if (!redis) throw new Error("Redis is not initialized");

  const queue = new Queue<TQueueJobTypes[T]>(name, {
    connection: redis,
    prefix: getQueuePrefix(name),
  });
  onTestFinished(async () => {
    try {
      await queue.obliterate({ force: true });
    } finally {
      try {
        await queue.close();
      } finally {
        redis.disconnect();
      }
    }
  });
  return queue;
}

async function setupObservationScheduling(
  evaluatorType: EvalTemplateType = EvalTemplateType.LLM_AS_JUDGE,
) {
  const { projectId, org } = await createOrgProjectAndApiKey();
  onTestFinished(async () => {
    await prisma.organization.delete({ where: { id: org.id } });
  });
  const observation = createTestObservation({ project_id: projectId });
  const ruleId = randomUUID();
  const evaluatorId = randomUUID();
  const rule: EvaluationRuleWithAssignments = {
    id: ruleId,
    ruleId,
    projectId,
    filter: [],
    sampling: new Decimal(1),
    status: "ACTIVE",
    targetObject: EvalTargetObject.EVENT,
    assignments: [
      {
        id: randomUUID(),
        evaluatorId,
        evaluator: { id: evaluatorId, projectId, type: evaluatorType },
        variableMapping: [],
      },
    ],
  };
  const params: Parameters<typeof scheduleObservationEvals>[0] = {
    configs: [rule],
    observation,
    loadSnapshot: () => observation,
    schedulerDeps: {
      ...createObservationEvalSchedulerDeps(),
      uploadObservationToS3: async () => `test/${observation.span_id}.json`,
    },
  };

  return {
    projectId,
    schedule: (batchActionId?: string) =>
      scheduleObservationEvals({
        ...params,
        ...(batchActionId && {
          batchActionId,
          executionScopeId: batchActionId,
          executionMode: "MANUAL",
        }),
      }),
    getExecutions: () =>
      prisma.jobExecution.findMany({
        where: { projectId, jobConfigurationId: ruleId },
      }),
  };
}

describe("Observation evaluation scheduling redelivery", () => {
  function setupCodeQueue() {
    const queue = createIsolatedObservationQueue(QueueName.CodeEvalExecution);
    const getQueue = vi
      .spyOn(CodeEvalExecutionQueue, "getInstance")
      .mockReturnValue(queue);
    onTestFinished(() => getQueue.mockRestore());
    return queue;
  }

  function setupLLMQueue() {
    const queue = createIsolatedObservationQueue(QueueName.LLMAsJudgeExecution);
    const getQueue = vi
      .spyOn(LLMAsJudgeExecutionQueue, "getInstance")
      .mockReturnValue(queue);
    onTestFinished(() => getQueue.mockRestore());
    return queue;
  }

  it.each([
    JobExecutionStatus.COMPLETED,
    JobExecutionStatus.ERROR,
    JobExecutionStatus.CANCELLED,
  ])("preserves a %s execution after its job is removed", async (status) => {
    const queue = setupLLMQueue();
    const { projectId, schedule, getExecutions } =
      await setupObservationScheduling();
    await schedule();
    const [original] = await queue.getWaiting();
    const id = original.data.payload.jobExecutionId;
    const endTime = new Date("2026-01-01T12:00:00.000Z");
    await prisma.jobExecution.update({
      where: { id, projectId },
      data: { status, endTime },
    });
    await original.remove();

    await schedule();

    expect(await getExecutions()).toMatchObject([{ id, status, endTime }]);
    expect(await queue.getWaiting()).toHaveLength(0);
  });

  it.each([EvalTemplateType.CODE, EvalTemplateType.LLM_AS_JUDGE])(
    "deduplicates concurrent %s deliveries in PostgreSQL and Redis",
    async (evaluatorType) => {
      const queue =
        evaluatorType === EvalTemplateType.CODE
          ? setupCodeQueue()
          : setupLLMQueue();
      const { schedule, getExecutions } =
        await setupObservationScheduling(evaluatorType);
      await Promise.all([schedule(), schedule()]);

      const executions = await getExecutions();
      expect(executions).toHaveLength(1);
      expect(await queue.getWaiting()).toMatchObject([
        { data: { payload: { jobExecutionId: executions[0].id } } },
      ]);
    },
  );

  it.each([EvalTemplateType.CODE, EvalTemplateType.LLM_AS_JUDGE])(
    "recovers a pending %s execution after its active job fails",
    async (evaluatorType) => {
      const queue =
        evaluatorType === EvalTemplateType.CODE
          ? setupCodeQueue()
          : setupLLMQueue();
      const worker = new Worker<TQueueJobTypes[ObservationQueueName]>(
        queue.name,
        undefined,
        {
          connection: await queue.client,
          prefix: getQueuePrefix(queue.name),
          autorun: false,
        },
      );
      onTestFinished(() => worker.close());
      const { schedule, getExecutions } =
        await setupObservationScheduling(evaluatorType);

      await schedule();
      const [pending] = await getExecutions();
      const token = randomUUID();
      const active = await worker.getNextJob(token, { block: false });
      if (!active) throw new Error("Expected an active evaluation job");
      expect(active.data.payload.jobExecutionId).toBe(pending.id);

      await Promise.all([schedule(), schedule()]);
      expect(await queue.getWaiting()).toHaveLength(0);

      // Finalize the job as BullMQ does when it exhausts stalled retries.
      await active.moveToFailed(
        new UnrecoverableError("job stalled more than allowable limit"),
        token,
      );
      await Promise.all([schedule(), schedule()]);

      expect(await getExecutions()).toMatchObject([
        {
          id: pending.id,
          status: JobExecutionStatus.PENDING,
          startTime: pending.startTime,
        },
      ]);
      expect(await queue.getFailed()).toMatchObject([{ id: active.id }]);
      const waiting = await queue.getWaiting();
      expect(waiting).toMatchObject([
        { data: { payload: { jobExecutionId: pending.id } } },
      ]);
      expect(waiting[0].id).not.toBe(active.id);
    },
  );

  it.each([false, true])(
    "recovers an enqueue error (Redis accepted the job: %s)",
    async (accepted) => {
      const queue = setupLLMQueue();
      const { schedule, getExecutions } = await setupObservationScheduling();
      const add = queue.add.bind(queue);
      const addSpy = vi
        .spyOn(queue, "add")
        .mockImplementationOnce(async (...args) => {
          if (accepted) await add(...args);
          throw new Error("enqueue interrupted");
        });
      onTestFinished(() => addSpy.mockRestore());

      await expect(schedule()).rejects.toThrow("enqueue interrupted");
      const pending = await getExecutions();
      expect(pending).toMatchObject([{ status: JobExecutionStatus.PENDING }]);
      expect(await queue.getWaiting()).toHaveLength(accepted ? 1 : 0);

      await schedule();

      expect(await getExecutions()).toMatchObject([
        {
          id: pending[0].id,
          status: JobExecutionStatus.PENDING,
          startTime: pending[0].startTime,
        },
      ]);
      expect(await queue.getWaiting()).toMatchObject([
        { data: { payload: { jobExecutionId: pending[0].id } } },
      ]);
    },
  );

  it("deduplicates each manual batch independently", async () => {
    const queue = setupLLMQueue();
    const { schedule, getExecutions } = await setupObservationScheduling();
    const firstBatch = randomUUID();
    const secondBatch = randomUUID();

    await schedule(firstBatch);
    await schedule(firstBatch);
    await schedule(secondBatch);

    const executions = await getExecutions();
    const jobs = await queue.getWaiting();
    expect(executions).toHaveLength(2);
    expect(jobs.map((job) => job.data.payload.batchActionId).sort()).toEqual(
      [firstBatch, secondBatch].sort(),
    );
    expect(jobs.map((job) => job.data.payload.jobExecutionId).sort()).toEqual(
      executions.map((execution) => execution.id).sort(),
    );
  });

  it("skips a late initial job while its delayed retry can proceed", async () => {
    const queue = setupLLMQueue();
    const { projectId, schedule, getExecutions } =
      await setupObservationScheduling();
    await schedule();
    const [original] = await queue.getWaiting();
    const id = original.data.payload.jobExecutionId;

    // The second delivery has observed PENDING when it reaches Queue.add.
    const add = queue.add.bind(queue);
    const addSpy = vi
      .spyOn(queue, "add")
      .mockImplementationOnce(async (...args) => {
        await add(
          original.name,
          {
            ...original.data,
            id: randomUUID(),
            retryBaggage: {
              attempt: 1,
              originalJobTimestamp: new Date(original.timestamp),
            },
          },
          { delay: 60_000 },
        );
        await prisma.jobExecution.update({
          where: { id, projectId },
          data: { status: JobExecutionStatus.DELAYED },
        });
        await original.remove();
        return add(...args);
      });
    onTestFinished(() => addSpy.mockRestore());
    await schedule();

    const [late] = await queue.getWaiting();
    const [retry] = await queue.getDelayed();
    const process = llmAsJudgeExecutionQueueProcessorBuilder(queue.name);

    await process(late);
    expect(await getExecutions()).toMatchObject([
      { id, status: JobExecutionStatus.DELAYED, endTime: null },
    ]);
    await late.remove();
    await schedule();
    expect(await queue.getWaiting()).toHaveLength(0);

    // The retry reaches evaluator resolution and cancels on the missing assignment.
    await process(retry);
    expect(await getExecutions()).toMatchObject([
      { id, status: JobExecutionStatus.CANCELLED, endTime: expect.any(Date) },
    ]);
  });
});

/**
 * Integration tests for production dependency factories.
 *
 * These tests verify that the production implementations of dependency factories
 * work correctly with real infrastructure (PostgreSQL, MinIO S3).
 *
 * Prerequisites:
 * - Local PostgreSQL running (via docker compose)
 * - Local MinIO running at the configured event upload endpoint
 */
describe("Production Dependency Factories Integration Tests", () => {
  let s3StorageService: StorageService;
  const bucketName = env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET || "langfuse";
  const minioAccessKeyId = "minio";
  const minioAccessKeySecret = "miniosecret";
  const minioEndpoint =
    env.LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT || "http://localhost:9090";

  // Track created files for cleanup
  let createdS3Paths: string[] = [];

  beforeAll(async () => {
    // Initialize S3 client for verification and cleanup
    s3StorageService = StorageServiceFactory.getInstance({
      credentials: storageKeys(minioAccessKeyId, minioAccessKeySecret),
      bucketName,
      endpoint: minioEndpoint,
      region: "auto",
      forcePathStyle: true,
      useAzureBlob: false,
    });
  });

  beforeEach(() => {
    createdS3Paths = [];
  });

  afterAll(async () => {
    // Clean up S3 files created during tests
    if (createdS3Paths.length > 0) {
      try {
        await s3StorageService.deleteFiles(createdS3Paths);
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  describe("createObservationEvalSchedulerDeps", () => {
    const deps = createObservationEvalSchedulerDeps();

    describe("upsertJobExecution", () => {
      it("should create a job execution record in the database", async () => {
        const { projectId } = await createOrgProjectAndApiKey();

        // Create required job configuration first
        const jobConfig = await prisma.jobConfiguration.create({
          data: {
            id: randomUUID(),
            projectId,
            filter: [],
            jobType: "EVAL",
            delay: 0,
            sampling: new Decimal("1"),
            targetObject: EvalTargetObject.EVENT,
            scoreName: "test-score",
            variableMapping: [],
          },
        });

        const jobExecutionId = randomUUID();
        const traceId = randomUUID();
        const observationId = randomUUID();

        // Execute
        const result = await deps.upsertJobExecution({
          id: jobExecutionId,
          projectId,
          jobConfigurationId: jobConfig.id,
          jobInputTraceId: traceId,
          jobInputObservationId: observationId,
          jobTemplateId: null,
        });

        // Verify
        expect(result).toEqual({ id: jobExecutionId });

        // Verify in database
        const dbRecord = await prisma.jobExecution.findUnique({
          where: { id: jobExecutionId, projectId },
        });

        expect(dbRecord).not.toBeNull();
        expect(dbRecord?.projectId).toBe(projectId);
        expect(dbRecord?.jobConfigurationId).toBe(jobConfig.id);
        expect(dbRecord?.jobInputTraceId).toBe(traceId);
        expect(dbRecord?.jobInputObservationId).toBe(observationId);
        expect(dbRecord?.status).toBe("PENDING");
        expect(dbRecord?.startTime).toBeInstanceOf(Date);
      }, 15_000);
    });

    describe("uploadObservationToS3", () => {
      it("should upload observation data to S3 and return the path", async () => {
        const { projectId } = await createOrgProjectAndApiKey();
        const observationId = randomUUID();
        const traceId = randomUUID();

        const observationData = {
          id: observationId,
          traceId,
          projectId,
          type: "GENERATION",
          input: { prompt: "Hello" },
          output: { response: "World" },
          model: "gpt-4",
          environment: "test",
        };

        // Execute
        const s3Path = await deps.uploadObservationToS3({
          projectId,
          traceId,
          observationId,
          data: observationData,
        });

        // Track for cleanup
        createdS3Paths.push(s3Path);

        // Verify path format (uses env prefix, defaults to "")
        const prefix = env.LANGFUSE_S3_EVENT_UPLOAD_PREFIX || "";
        expect(s3Path).toBe(
          `${prefix}evals/${projectId}/traces/${traceId}/observations/${observationId}.json`,
        );

        // Verify file exists in S3 by checking it was created with the correct path
        // Note: Download may fail in test environment without proper S3 setup
        expect(s3Path).toBeTruthy();
      });
    });
  });

  describe("createProductionEvalExecutionDeps", () => {
    const deps = createProductionEvalExecutionDeps();

    describe("updateJobExecution", () => {
      it("should update job execution status to COMPLETED", async () => {
        const { projectId } = await createOrgProjectAndApiKey();

        // Create required job configuration
        const jobConfig = await prisma.jobConfiguration.create({
          data: {
            id: randomUUID(),
            projectId,
            filter: [],
            jobType: "EVAL",
            delay: 0,
            sampling: new Decimal("1"),
            targetObject: EvalTargetObject.EVENT,
            scoreName: "test-score",
            variableMapping: [],
          },
        });

        // Create a job execution
        const jobExecution = await prisma.jobExecution.create({
          data: {
            projectId,
            jobConfigurationId: jobConfig.id,
            jobInputTraceId: randomUUID(),
            jobInputObservationId: randomUUID(),
            status: "PENDING",
          },
        });

        const scoreId = randomUUID();
        const traceId = randomUUID();
        const endTime = new Date();

        // Execute
        await deps.updateJobExecution({
          id: jobExecution.id,
          projectId,
          data: {
            status: JobExecutionStatus.COMPLETED,
            endTime,
            jobOutputScoreId: scoreId,
            executionTraceId: traceId,
          },
        });

        // Verify
        const updated = await prisma.jobExecution.findUnique({
          where: { id: jobExecution.id },
        });

        expect(updated?.status).toBe("COMPLETED");
        expect(updated?.endTime).toEqual(endTime);
        expect(updated?.jobOutputScoreId).toBe(scoreId);
        expect(updated?.executionTraceId).toBe(traceId);
      });

      it("should update job execution status to ERROR with error message", async () => {
        const { projectId } = await createOrgProjectAndApiKey();

        // Create required job configuration
        const jobConfig = await prisma.jobConfiguration.create({
          data: {
            id: randomUUID(),
            projectId,
            filter: [],
            jobType: "EVAL",
            delay: 0,
            sampling: new Decimal("1"),
            targetObject: EvalTargetObject.EVENT,
            scoreName: "test-score",
            variableMapping: [],
          },
        });

        // Create a job execution
        const jobExecution = await prisma.jobExecution.create({
          data: {
            projectId,
            jobConfigurationId: jobConfig.id,
            jobInputTraceId: randomUUID(),
            jobInputObservationId: randomUUID(),
            status: "PENDING",
          },
        });

        // Execute
        await deps.updateJobExecution({
          id: jobExecution.id,
          projectId,
          data: {
            status: JobExecutionStatus.ERROR,
            endTime: new Date(),
          },
        });

        // Verify
        const updated = await prisma.jobExecution.findUnique({
          where: { id: jobExecution.id },
        });

        expect(updated?.status).toBe("ERROR");
        expect(updated?.endTime).toBeTruthy();
      });
    });

    describe("uploadScore", () => {
      it("should upload score event to S3 without throwing", async () => {
        const { projectId } = await createOrgProjectAndApiKey();
        const scoreId = randomUUID();
        const eventId = randomUUID();

        const scoreEvent = {
          id: scoreId,
          name: "test-eval-score",
          value: 0.85,
          traceId: randomUUID(),
          observationId: randomUUID(),
          source: "EVAL",
          comment: "Test evaluation",
          dataType: "NUMERIC",
        };

        // Execute - should not throw
        await expect(
          deps.uploadScore({
            projectId,
            scoreId,
            eventId,
            event: scoreEvent,
          }),
        ).resolves.not.toThrow();
      });
    });
  });

  describe("Integration: Scheduler creates job that can be updated by Executor", () => {
    it("should support the full workflow of job creation and status updates", async () => {
      const { projectId } = await createOrgProjectAndApiKey();

      // Create required job configuration
      const jobConfig = await prisma.jobConfiguration.create({
        data: {
          id: randomUUID(),
          projectId,
          filter: [],
          jobType: "EVAL",
          delay: 0,
          sampling: new Decimal("1"),
          targetObject: EvalTargetObject.EVENT,
          scoreName: "integration-test-score",
          variableMapping: [],
        },
      });

      const traceId = randomUUID();
      const observationId = randomUUID();
      const jobExecutionId = randomUUID();

      const schedulerDeps = createObservationEvalSchedulerDeps();
      const executorDeps = createProductionEvalExecutionDeps();

      // Step 1: Scheduler creates job execution
      await schedulerDeps.upsertJobExecution({
        id: jobExecutionId,
        projectId,
        jobConfigurationId: jobConfig.id,
        jobInputTraceId: traceId,
        jobInputObservationId: observationId,
        jobTemplateId: null,
      });

      // Step 2: Scheduler uploads observation to S3
      const observationData = {
        id: observationId,
        traceId,
        projectId,
        type: "GENERATION",
        input: { prompt: "What is 2+2?" },
        output: { response: "4" },
        model: "gpt-4",
        environment: "test",
      };

      const s3Path = await schedulerDeps.uploadObservationToS3({
        projectId,
        traceId,
        observationId,
        data: observationData,
      });
      createdS3Paths.push(s3Path);

      // Verify job is PENDING
      let jobExecution = await prisma.jobExecution.findUnique({
        where: { id: jobExecutionId },
      });
      expect(jobExecution?.status).toBe("PENDING");

      // Step 3: Executor processes and updates to COMPLETED
      const scoreId = randomUUID();
      const executionTraceId = randomUUID();

      await executorDeps.updateJobExecution({
        id: jobExecutionId,
        projectId,
        data: {
          status: JobExecutionStatus.COMPLETED,
          endTime: new Date(),
          jobOutputScoreId: scoreId,
          executionTraceId,
        },
      });

      // Step 4: Executor uploads score to S3
      const eventId = randomUUID();
      await executorDeps.uploadScore({
        projectId,
        scoreId,
        eventId,
        event: {
          id: scoreId,
          name: "integration-test-score",
          value: 1.0,
          traceId,
          observationId,
          source: "EVAL",
          dataType: "NUMERIC",
        },
      });

      createdS3Paths.push(
        `${buildEvalScoreBucketPrefix({ projectId, scoreId })}${eventId}.json`,
      );

      // Verify final state
      jobExecution = await prisma.jobExecution.findUnique({
        where: { id: jobExecutionId },
      });

      expect(jobExecution?.status).toBe("COMPLETED");
      expect(jobExecution?.jobOutputScoreId).toBe(scoreId);
      expect(jobExecution?.executionTraceId).toBe(executionTraceId);
    });
  });
});
