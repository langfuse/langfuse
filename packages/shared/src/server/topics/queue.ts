import { createHash } from "node:crypto";
import { Queue } from "bullmq";
import { QueueJobs, QueueName, type TQueueJobTypes } from "../queues";
import { createBullMQQueueOptionsWithRedis } from "../redis/redis";
import { logger } from "../logger";
import { readTopicExecution } from "./execution-store";
import type { TopicExecution } from "../../topics";

const RETENTION_SECONDS = 7 * 86400;
const ownsExecution = (state: string) =>
  ["active", "waiting", "delayed", "prioritized", "waiting-children"].includes(
    state,
  );
type TopicsUpdateJob = TQueueJobTypes[QueueName.TopicsUpdate];
type TopicsSetupJob = TQueueJobTypes[QueueName.TopicsSetup];
type TopicsWindowAssignmentJob =
  TQueueJobTypes[QueueName.TopicsWindowAssignment];

function createTopicsQueue<
  Job extends TopicsUpdateJob | TopicsSetupJob | TopicsWindowAssignmentJob,
>(
  queueName:
    | QueueName.TopicsUpdate
    | QueueName.TopicsSetup
    | QueueName.TopicsWindowAssignment,
): Queue<Job> | null {
  const options = createBullMQQueueOptionsWithRedis(queueName);
  if (!options) return null;
  const queue = new Queue<Job>(queueName, {
    ...options,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: { age: 86400, count: 1000 },
      removeOnFail: { age: RETENTION_SECONDS, count: 1000 },
    },
  });
  queue.on("error", (error) => logger.error(`${queueName} queue error`, error));
  return queue;
}
export class TopicsUpdateQueue {
  private static instance: Queue<TopicsUpdateJob> | null = null;
  static getInstance(): Queue<TopicsUpdateJob> | null {
    if (!this.instance)
      this.instance = createTopicsQueue(QueueName.TopicsUpdate);
    return this.instance;
  }
}
/** The clock of rule setups; each job delays itself while its setup runs. */
export class TopicsSetupQueue {
  private static instance: Queue<TopicsSetupJob> | null = null;
  static getInstance(): Queue<TopicsSetupJob> | null {
    if (!this.instance)
      this.instance = createTopicsQueue(QueueName.TopicsSetup);
    return this.instance;
  }
}
/** Its own queue, so only workers that opt in run it and it never holds up a fit. */
export class TopicsWindowAssignmentQueue {
  private static instance: Queue<TopicsWindowAssignmentJob> | null = null;
  static getInstance(): Queue<TopicsWindowAssignmentJob> | null {
    if (!this.instance)
      this.instance = createTopicsQueue(QueueName.TopicsWindowAssignment);
    return this.instance;
  }
}

/** Idempotent per run: the job ID is the run ID. A priority runs after unprioritized jobs. */
export async function enqueueTopicRuleRefit(
  projectId: string,
  runId: string,
  priority?: number,
): Promise<void> {
  const queue = TopicsUpdateQueue.getInstance();
  if (!queue) throw new Error("Topics rule refits require the update queue.");
  await queue.add(
    QueueJobs.TopicsRuleRefit,
    {
      id: runId,
      timestamp: new Date(),
      name: QueueJobs.TopicsRuleRefit,
      payload: { projectId, runId },
    },
    { jobId: runId, priority },
  );
}

/** Idempotent per run. A retry resumes from the progress on the job. */
export async function enqueueTopicWindowAssignment(
  projectId: string,
  runId: string,
): Promise<void> {
  const queue = TopicsWindowAssignmentQueue.getInstance();
  if (!queue) throw new Error("Topics window assignment requires Redis.");
  const id = `${runId}-window-assignment`;
  await queue.add(
    QueueJobs.TopicsWindowAssignment,
    {
      id,
      timestamp: new Date(),
      name: QueueJobs.TopicsWindowAssignment,
      payload: { projectId, runId },
    },
    {
      jobId: id,
      // A ClickHouse replica can lag behind the topic definitions just published.
      delay: 30_000,
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
    },
  );
}

/** Idempotent per setup: the job ID derives from the rule and the setup's start. */
export async function enqueueTopicRuleSetup(
  projectId: string,
  ruleId: string,
  startedAt: string,
): Promise<void> {
  const queue = TopicsSetupQueue.getInstance();
  if (!queue) throw new Error("Topics setup requires Redis.");
  const id = createHash("sha256")
    .update(JSON.stringify([projectId, ruleId, startedAt]))
    .digest("hex");
  await queue.add(
    QueueJobs.TopicsSetup,
    {
      id,
      timestamp: new Date(),
      name: QueueJobs.TopicsSetup,
      payload: { projectId, ruleId },
    },
    { jobId: id },
  );
}

/** Idempotent per estimate run: the job ID is the run ID. */
export async function enqueueTopicCostEstimate(
  projectId: string,
  estimateKey: string,
  runId: string,
): Promise<void> {
  const queue = TopicsSetupQueue.getInstance();
  if (!queue) throw new Error("Topics cost estimates require Redis.");
  await queue.add(
    QueueJobs.TopicsSetup,
    {
      id: runId,
      timestamp: new Date(),
      name: QueueJobs.TopicsSetup,
      payload: { projectId, estimateKey },
    },
    { jobId: runId },
  );
}

/** Idempotent per backfill: the job ID derives from its ID. */
export async function enqueueTopicFacetBackfill(
  projectId: string,
  facetBackfillId: string,
): Promise<void> {
  const queue = TopicsSetupQueue.getInstance();
  if (!queue) throw new Error("Topics backfills require Redis.");
  const id = createHash("sha256")
    .update(JSON.stringify([projectId, facetBackfillId, "facet-backfill"]))
    .digest("hex");
  await queue.add(
    QueueJobs.TopicsSetup,
    {
      id,
      timestamp: new Date(),
      name: QueueJobs.TopicsSetup,
      payload: { projectId, facetBackfillId },
    },
    { jobId: id },
  );
}

const snapshotSetupJobId = (projectId: string, executionId: string) =>
  createHash("sha256")
    .update(JSON.stringify([projectId, executionId, "snapshot-setup"]))
    .digest("hex");

/** Idempotent per snapshot: summarizes its traces, then enqueues its update. */
export async function enqueueTopicSnapshotSetup(
  projectId: string,
  executionId: string,
): Promise<void> {
  const queue = TopicsSetupQueue.getInstance();
  if (!queue) throw new Error("Topics setup requires Redis.");
  const id = snapshotSetupJobId(projectId, executionId);
  // A resume reuses the ID; a finished earlier job would make the add a no-op.
  const previous = await queue.getJob(id);
  if (
    previous &&
    ((await previous.isCompleted()) || (await previous.isFailed()))
  )
    await previous.remove();
  await queue.add(
    QueueJobs.TopicsSetup,
    {
      id,
      timestamp: new Date(),
      name: QueueJobs.TopicsSetup,
      payload: { projectId, executionId },
    },
    { jobId: id },
  );
}

export async function getTopicExecutionQueueState(execution: TopicExecution) {
  const { projectId, id: executionId } = execution;
  // A snapshot summarizing first has only its setup job until the fit is enqueued.
  if (execution.phase === "summarizing") {
    const queue = TopicsSetupQueue.getInstance();
    if (!queue) return "unknown" as const;
    const job = await queue.getJob(snapshotSetupJobId(projectId, executionId));
    return job ? job.getState() : ("missing" as const);
  }
  const queue = TopicsUpdateQueue.getInstance();
  if (!queue)
    throw new Error("Topics requires the local development server and Redis.");
  const job = await queue.getJob(executionId);
  if (
    !job ||
    job.data.payload.projectId !== projectId ||
    !("executionId" in job.data.payload) ||
    job.data.payload.executionId !== executionId
  )
    return "missing" as const;
  return job.getState();
}

/** Idempotent per execution: the job ID is the execution ID. */
export async function enqueueTopicExecution(
  projectId: string,
  executionId: string,
): Promise<void> {
  const execution = await readTopicExecution(projectId, executionId);
  if (!execution) throw new Error("Topics execution scope mismatch.");
  const queue = TopicsUpdateQueue.getInstance();
  if (!queue)
    throw new Error("Topics requires the local development server and Redis.");
  if (
    execution.status === "completed" ||
    (execution.status === "completed_with_errors" &&
      !execution.facets.some(
        (facet) => facet.outcome === "pending" || facet.outcome === "failed",
      ))
  )
    return;
  const job = await queue.getJob(executionId);
  if (job) {
    if (
      job.data.payload.projectId !== projectId ||
      !("executionId" in job.data.payload) ||
      job.data.payload.executionId !== executionId
    )
      throw new Error("Topics queue job scope mismatch.");
    const state = await job.getState();
    if (ownsExecution(state)) return;
    if (state !== "failed" && state !== "completed")
      throw new Error("Topics queue job is not ready to resume.");
    try {
      await job.retry(state);
    } catch (error) {
      if (!ownsExecution(await job.getState())) throw error;
    }
    return;
  }
  await queue.add(
    QueueJobs.Topics,
    {
      id: executionId,
      name: QueueJobs.Topics,
      timestamp: new Date(),
      payload: { projectId, executionId },
    },
    { jobId: executionId },
  );
}
