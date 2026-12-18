// Audit log export job for one organization: exports the audit logs ClickHouse
// stored in one insert-time window, writes the manifest, and handles failures.

import { Job } from "bullmq";
import { prisma } from "@langfuse/shared/src/db";
import {
  QueueName,
  TQueueJobTypes,
  logger,
  getCurrentSpan,
  QueueJobs,
} from "@langfuse/shared/src/server";
import { WORKER_HOST_ID } from "../../utils/hostId";
import {
  completeBlobExportRun,
  endEmptyBlobExportRun,
  handleBlobExportRunFailure,
  openBlobExportStorage,
  startBlobExportRun,
  writeBlobExportManifest,
} from "./exportRun";
import {
  getAuditLogExportMinEventTimestamp,
  getBlobExportWindow,
  getMinInsertedAtForAuditLogExport,
} from "./exportWindow";
import { type BlobExportTarget } from "./terminalExportError";
import { processBlobStorageExport } from "./exportTable";

/** The manifest's export source of an organization audit log export. */
const AUDIT_LOG_EXPORT_SOURCE = "AUDIT_LOGS";

type BlobStorageOrgJobData = Extract<
  TQueueJobTypes[QueueName.BlobStorageIntegrationProcessingQueue],
  { name: QueueJobs.BlobStorageIntegrationOrgProcessingJob }
>;

export const handleBlobStorageIntegrationOrgJob = async (
  job: Job<BlobStorageOrgJobData>,
) => {
  const { orgId } = job.data.payload;

  const span = getCurrentSpan();
  if (span) {
    span.setAttribute("messaging.bullmq.job.input.jobId", job.data.id);
    span.setAttribute("messaging.bullmq.job.input.orgId", orgId);
    if (job.id !== undefined) {
      span.setAttribute("messaging.bullmq.job.id", job.id);
    }
    span.setAttribute("job.attemptsMade", job.attemptsMade);
    span.setAttribute("host.name", WORKER_HOST_ID);
  }

  logger.info(
    `[BLOB INTEGRATION] Processing audit log export for organization ${orgId}`,
  );

  const integration = await prisma.blobStorageIntegration.findUnique({
    where: { orgId },
  });
  if (!integration) {
    logger.warn(
      `[BLOB INTEGRATION] Audit log export not found for organization ${orgId}`,
    );
    return;
  }

  const target: BlobExportTarget = { integrationId: integration.id, orgId };

  const runStartTime = await startBlobExportRun({
    target,
    enabled: integration.enabled,
  });
  if (!runStartTime) return;
  const run = {
    target,
    lastSyncAt: integration.lastSyncAt,
    exportMode: integration.exportMode,
    runStartTime,
  };

  // Windows are on insert time. The lag buffer covers inserts still in
  // progress, replica lag and clock skew between the worker and ClickHouse.
  const window = getBlobExportWindow({
    minTimestamp: await getMinInsertedAtForAuditLogExport({
      orgId,
      lastSyncAt: integration.lastSyncAt,
      exportMode: integration.exportMode,
      exportStartDate: integration.exportStartDate,
      createdAt: integration.createdAt,
    }),
    exportFrequency: integration.exportFrequency,
    now: new Date(),
  });

  logger.info(
    `[BLOB INTEGRATION] Audit log export window for organization ${orgId}: [${window.minTimestamp.toISOString()}, ${window.maxTimestamp.toISOString()}) on insert time, exportMode: ${integration.exportMode}, lastSyncAt: ${integration.lastSyncAt?.toISOString() ?? "none"}`,
  );

  if (window.minTimestamp >= window.maxTimestamp) {
    await endEmptyBlobExportRun(run, window);
    return;
  }

  try {
    const { storageService, exportTuning } = await openBlobExportStorage({
      integration,
      owner: target,
      orgId,
    });

    const prefix = integration.prefix || undefined;
    const file = await processBlobStorageExport({
      table: "audit_logs",
      orgId,
      minEventTimestamp: getAuditLogExportMinEventTimestamp(integration),
      auditLogFieldGroups: integration.exportFieldGroups,
      minTimestamp: window.minTimestamp,
      maxTimestamp: window.maxTimestamp,
      storageService,
      prefix,
      type: integration.type,
      fileType: integration.fileType,
      compressed: integration.compressed,
      gzipLevel: exportTuning.gzipLevel,
      partSizeBytes: exportTuning.partSizeBytes,
      maxConcurrentParts: exportTuning.maxConcurrentParts,
      maxPartAttempts: exportTuning.maxPartAttempts,
      bullmqJobId: job.id,
      bullmqAttemptsMade: job.attemptsMade,
    });

    // The manifest is the run's commit point: written strictly after the file
    // upload succeeded. A failure here fails the run, so lastSyncAt does not
    // advance and the retry idempotently overwrites the file.
    await writeBlobExportManifest({
      storageService,
      prefix,
      owner: target,
      exportSource: AUDIT_LOG_EXPORT_SOURCE,
      window,
      files: [file],
    });

    await completeBlobExportRun(run, window);
  } catch (error) {
    await handleBlobExportRunFailure({
      target,
      job,
      error,
      disabledMessage: (orgName) =>
        `The audit log export for organization "${orgName}" has been disabled after a configuration fault. This usually means the destination configuration or credentials are no longer valid. Once you have updated them, re-enable the export in the audit log export settings and it will pick up right where it left off.`,
    });
  }
};
