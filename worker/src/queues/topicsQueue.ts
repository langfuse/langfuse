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

// Long enough for the stopping worker to leave the queue.
const INTERRUPTED_REFIT_DELAY_MS = 30_000;

/** Snapshot fits and rule refits share the update queue and its concurrency. */
export const topicsUpdateQueueProcessor: Processor<
  TQueueJobTypes[QueueName.TopicsUpdate]
> = async (job, token) => {
  const { data } = job;
  return withTopicsOrg(data.payload.projectId, async () => {
    switch (data.name) {
      case QueueJobs.Topics:
        return processTopicUpdateExecution(data.payload);
      case QueueJobs.TopicsRuleRefit:
        // A deploy ended the fit; the run is pending again, so another worker repeats it.
        if ((await processTopicRuleRefit(data.payload)) === "interrupted") {
          await job.moveToDelayed(
            Date.now() + INTERRUPTED_REFIT_DELAY_MS,
            token,
          );
          throw new DelayedError();
        }
        return;
    }
  });
};
