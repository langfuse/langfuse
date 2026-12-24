import { DelayedError, type Processor } from "bullmq";
import {
  QueueJobs,
  QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import {
  processTopicRuleRefit,
  processTopicUpdateExecution,
} from "../features/topics/processTopicsExecution";
import { withTopicsOrg } from "../features/topics/orgContext";
import { processTopicWindowAssignment } from "../features/topics/windowAssignment";

// Long enough for the stopping worker to leave the queue.
const INTERRUPTED_REFIT_DELAY_MS = 30_000;

/** Snapshot fits and rule refits share the update queue and its concurrency. */
export const topicsUpdateQueueProcessor: Processor<
  TQueueJobTypes[QueueName.TopicsUpdate]
> = async (job) => {
  const { data } = job;
  return withTopicsOrg(data.payload.projectId, async () => {
    switch (data.name) {
      case QueueJobs.Topics:
        return processTopicUpdateExecution(data.payload);
      case QueueJobs.TopicsRuleRefit:
        // A deploy ended the fit; the run is pending again, so another worker repeats it.
        if ((await processTopicRuleRefit(data.payload)) === "interrupted") {
          // job.token: WorkerManager's wrapper does not forward the processor's token.
          await job.moveToDelayed(
            Date.now() + INTERRUPTED_REFIT_DELAY_MS,
            job.token,
          );
          throw new DelayedError();
        }
        return;
    }
  });
};

export const topicsWindowAssignmentQueueProcessor: Processor<
  TQueueJobTypes[QueueName.TopicsWindowAssignment]
> = async (job) => {
  const { data } = job;
  const outcome = await withTopicsOrg(data.payload.projectId, () =>
    processTopicWindowAssignment(data.payload, (payload) =>
      job.updateData({ ...data, payload }),
    ),
  );
  // A deploy stopped the job; its saved progress lets another worker resume it.
  if (outcome === "interrupted") {
    await job.moveToDelayed(Date.now() + INTERRUPTED_REFIT_DELAY_MS, job.token);
    throw new DelayedError();
  }
};
