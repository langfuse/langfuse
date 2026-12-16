import { Processor } from "bullmq";
import { logger, QueueJobs } from "@langfuse/shared/src/server";
import { handleUsageThresholdAlertJob } from "../features/usageThresholdAlerts/handleUsageThresholdAlertJob";
import { handleUsageThresholdAlertFanOutJob } from "../features/usageThresholdAlerts/handleUsageThresholdAlertFanOutJob";

export const usageThresholdAlertQueueProcessor: Processor = async (job) => {
  if (job.name === QueueJobs.UsageThresholdAlertJob) {
    logger.info("Executing Usage Threshold Alert Job", job.data);
    return await handleUsageThresholdAlertJob(job);
  }
  if (job.name === QueueJobs.UsageThresholdAlertFanOutJob) {
    logger.info("Executing Usage Threshold Alert Fan Out Job");
    return await handleUsageThresholdAlertFanOutJob();
  }
};
