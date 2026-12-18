import { DelayedError, Processor } from "bullmq";
import {
  QueueJobs,
  logger,
  instrumentAsync,
} from "@langfuse/shared/src/server";
import { handleBlobStorageIntegrationSchedule } from "../features/blobstorage/handleBlobStorageIntegrationSchedule";
import { handleBlobStorageIntegrationProjectJob } from "../features/blobstorage/handleBlobStorageIntegrationProjectJob";
import { handleBlobStorageIntegrationOrgJob } from "../features/blobstorage/handleBlobStorageIntegrationOrgJob";
import { getBlobExportShutdownSignal } from "../features/blobstorage/inFlightExports";
import { SpanKind } from "@opentelemetry/api";

export const blobStorageIntegrationProcessor: Processor = async (job) => {
  if (job.name === QueueJobs.BlobStorageIntegrationJob) {
    logger.info("Executing Blob Storage Integration Job");
    try {
      return await handleBlobStorageIntegrationSchedule();
    } catch (error) {
      logger.error("Error executing BlobStorageIntegrationJob", error);
      throw error;
    }
  }
};

// Project exports and organization audit log exports share the queue; the job
// name selects the handler.
export const blobStorageIntegrationProcessingProcessor: Processor = async (
  job,
) => {
  const isProjectJob =
    job.name === QueueJobs.BlobStorageIntegrationProcessingJob;
  const isOrgJob =
    job.name === QueueJobs.BlobStorageIntegrationOrgProcessingJob;
  if (isProjectJob || isOrgJob) {
    return await instrumentAsync(
      {
        name: isProjectJob
          ? "process blob-storage-project"
          : "process blob-storage-org",
        startNewTrace: true,
        spanKind: SpanKind.CONSUMER,
      },
      async () => {
        try {
          return isProjectJob
            ? await handleBlobStorageIntegrationProjectJob(job)
            : await handleBlobStorageIntegrationOrgJob(job);
        } catch (error) {
          // Hand the job back to the queue instead of letting ECS kill it
          // mid-export: a re-queue costs neither an attempt nor a stall.
          if (getBlobExportShutdownSignal().aborted) {
            logger.info(
              `[BLOB INTEGRATION] Re-queued blob storage export job ${job.id} on worker shutdown`,
            );
            // job.token: WorkerManager.metricWrapper does not forward the
            // processor's token argument.
            await job.moveToDelayed(Date.now(), job.token);
            throw new DelayedError();
          }
          logger.error(
            isProjectJob
              ? "Error executing BlobStorageIntegrationProcessingJob"
              : "Error executing BlobStorageIntegrationOrgProcessingJob",
            error,
          );
          throw error;
        }
      },
    );
  }
};
