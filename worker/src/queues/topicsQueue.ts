import { DelayedError, type Processor } from "bullmq";
import {
  logger,
  QueueJobs,
  QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import {
  processTopicRuleRefit,
  processTopicUpdateExecution,
} from "../features/topics/processTopicsExecution";
import { withTopicsOrg } from "../features/topics/orgContext";
import {
  getTopicsUpdateShutdownSignal,
  isTopicsUpdateShutdownError,
  registerInFlightTopicsUpdate,
  unregisterInFlightTopicsUpdate,
} from "../features/topics/inFlightUpdates";

/** Snapshot fits and rule refits share the update queue and its concurrency. */
export const topicsUpdateQueueProcessor: Processor<
  TQueueJobTypes[QueueName.TopicsUpdate]
> = async (job) => {
  const { data } = job;
  const targetId =
    data.name === QueueJobs.TopicsRuleRefit
      ? data.payload.runId
      : data.payload.executionId;
  const handle = registerInFlightTopicsUpdate({
    jobId: job.id,
    projectId: data.payload.projectId,
    jobName: data.name,
    targetId,
    startedAt: Date.now(),
  });
  try {
    return await withTopicsOrg(data.payload.projectId, async () => {
      switch (data.name) {
        case QueueJobs.Topics:
          return processTopicUpdateExecution(data.payload);
        case QueueJobs.TopicsRuleRefit:
          return processTopicRuleRefit(data.payload, {
            signal: getTopicsUpdateShutdownSignal(),
            attempt: job.attemptsMade ?? 0,
            maxAttempts: job.opts?.attempts ?? 1,
          });
      }
    });
  } catch (error) {
    if (
      data.name === QueueJobs.TopicsRuleRefit &&
      isTopicsUpdateShutdownError(error) &&
      getTopicsUpdateShutdownSignal().aborted
    ) {
      logger.info(
        `[TOPICS] Re-queued Topics rule refit job ${job.id} on worker shutdown`,
        { projectId: data.payload.projectId, runId: data.payload.runId },
      );
      // job.token: WorkerManager.metricWrapper does not forward the
      // processor's token argument.
      await job.moveToDelayed(Date.now(), job.token);
      throw new DelayedError();
    }
    throw error;
  } finally {
    unregisterInFlightTopicsUpdate(handle);
  }
};
