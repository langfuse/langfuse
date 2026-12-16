import { Processor } from "bullmq";
import {
  instrumentAsync,
  logger,
  QueueJobs,
} from "@langfuse/shared/src/server";
import { SpanKind } from "@opentelemetry/api";
import { handleCloudUsageSpikeAlertJob } from "../ee/cloudUsageSpikeAlerts/handleCloudUsageSpikeAlertJob";

export const cloudUsageSpikeAlertQueueProcessor: Processor = async (job) => {
  if (job.name === QueueJobs.CloudUsageSpikeAlertJob) {
    return await instrumentAsync(
      {
        name: "process cloud-usage-spike-alert",
        startNewTrace: true,
        spanKind: SpanKind.CONSUMER,
      },
      async () => {
        logger.info(
          "[CloudUsageSpikeAlertJob] Executing Cloud Usage Spike Alert Job",
          {
            jobId: job.id,
            jobName: job.name,
            timestamp: new Date().toISOString(),
          },
        );
        try {
          return await handleCloudUsageSpikeAlertJob();
        } catch (error) {
          logger.error(
            "[CloudUsageSpikeAlertJob] Error executing Cloud Usage Spike Alert Job",
            {
              jobId: job.id,
              error,
              timestamp: new Date().toISOString(),
            },
          );
          throw error;
        }
      },
    );
  }
};
