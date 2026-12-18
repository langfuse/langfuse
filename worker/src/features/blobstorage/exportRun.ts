// The run lifecycle shared by the project export and the organization audit log
// export: claiming the integration, the customer storage client, the manifest
// that commits a run, recording success, and handling failure.

import { Job, UnrecoverableError } from "bullmq";
import { randomUUID } from "crypto";
import { prisma, type BlobStorageIntegration } from "@langfuse/shared/src/db";
import { createBlobStorageRoleCredentials } from "@langfuse/shared/src/server/ee/storageRoleAuth/blobStorageRoleCredentials";
import {
  logger,
  StorageService,
  StorageServiceFactory,
  storageKeys,
  blobStorageEndpointConnectionValidationOptions,
  assertGcsBlobStorageBucketAllowed,
  BlobStorageIntegrationProcessingQueue,
  QueueJobs,
  validateBlobStorageBucketHost,
  validateBlobStorageEndpoint,
} from "@langfuse/shared/src/server";
import {
  type BlobStorageExportMode,
  BlobStorageIntegrationType,
  StorageIntegrationAuthType,
  DEFAULT_BLOB_EXPORT_PART_SIZE_BYTES,
  resolveBlobExportTuning,
} from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import { errorChainText } from "./abortClassification";
import { classifyCustomerFault } from "./isCustomerFaultError";
import {
  isMultipartPartLimitError,
  BLOB_EXPORT_PART_LIMIT_ERROR_MESSAGE,
} from "./partLimitError";
import { clearLastErrorRecordedBefore, setLastError } from "./planDisable";
import { isRecordNotFoundError } from "../integrations/prismaErrors";
import { isFinalBullmqAttempt } from "../integrations/bullmqAttempts";
import { isExportCaughtUp } from "../../services/exportStalenessMetric";
import {
  buildBlobExportManifest,
  buildBlobExportManifestKey,
  describeBlobExportOwner,
  getBlobExportOwnerFields,
  type BlobExportManifestFile,
  type BlobExportOwner,
  isProjectOwner,
} from "./manifest";
import {
  BLOB_STORAGE_SCHEDULER_INTERVAL_MS,
  getNextBlobExportSyncAt,
  isBlobExportWindowCaughtUp,
  type BlobExportWindow,
} from "./exportWindow";
import {
  extractStorageErrorMessage,
  notifyBlobStorageExportFailed,
  recordTerminalExportError,
  type BlobExportTarget,
} from "./terminalExportError";
import { getBlobExportShutdownSignal } from "./inFlightExports";

/**
 * The processing job that exports an owner's window starting at `windowStart`.
 * The jobId dedupes the scheduler's job against a catch-up job for the same
 * window. removeOnFail cleans up failed jobs so they don't block re-queuing.
 */
export const buildBlobExportJob = (
  owner: BlobExportOwner,
  windowStart: string,
) => {
  const job = <TName extends QueueJobs, TPayload>(
    name: TName,
    payload: TPayload,
    jobId: string,
  ) => ({
    name,
    data: { id: randomUUID(), name, timestamp: new Date(), payload },
    opts: { jobId, removeOnFail: true },
  });
  return isProjectOwner(owner)
    ? job(
        QueueJobs.BlobStorageIntegrationProcessingJob,
        { projectId: owner.projectId },
        `${owner.projectId}-${windowStart}`,
      )
    : job(
        QueueJobs.BlobStorageIntegrationOrgProcessingJob,
        { orgId: owner.orgId },
        `org-${owner.orgId}-${windowStart}`,
      );
};

/**
 * Marks the integration as running. Returns the run's start time, or null when
 * there is nothing to run: the integration is disabled or was deleted.
 */
export const startBlobExportRun = async ({
  target,
  enabled,
}: {
  target: BlobExportTarget;
  enabled: boolean;
}): Promise<Date | null> => {
  const subject = describeBlobExportOwner(target);
  if (!enabled) {
    logger.info(
      `[BLOB INTEGRATION] Blob storage integration is disabled for ${subject}`,
    );
    await prisma.blobStorageIntegration.updateMany({
      where: { id: target.integrationId },
      data: { runStartedAt: null },
    });
    return null;
  }

  const runStartTime = new Date();
  const { count: claimed } = await prisma.blobStorageIntegration.updateMany({
    where: { id: target.integrationId },
    data: { runStartedAt: runStartTime },
  });
  if (claimed === 0) {
    logger.info(
      `[BLOB INTEGRATION] Blob storage integration for ${subject} was deleted before the run started; dropping obsolete job`,
    );
    return null;
  }
  return runStartTime;
};

/** A claimed run, with the integration's state when the run claimed it. */
type BlobExportRun = {
  target: BlobExportTarget;
  lastSyncAt: Date | null;
  exportMode: BlobStorageExportMode;
  runStartTime: Date;
};

// The success and empty-window writes apply only while this run still owns
// the export: a save that resets it changes lastSyncAt or exportMode, and
// another run's claim changes runStartedAt (saves and finished runs null it).
const whereOwnedByRun = (run: BlobExportRun) => ({
  id: run.target.integrationId,
  lastSyncAt: run.lastSyncAt,
  exportMode: run.exportMode,
  OR: [{ runStartedAt: run.runStartTime }, { runStartedAt: null }],
});

/** Ends a run whose window is empty. */
export const endEmptyBlobExportRun = async (
  run: BlobExportRun,
  window: BlobExportWindow,
): Promise<void> => {
  const { target, lastSyncAt, runStartTime } = run;
  logger.info(
    `[BLOB INTEGRATION] Skipping export for ${describeBlobExportOwner(target)}: time window is empty (min: ${window.minTimestamp.toISOString()}, max: ${window.maxTimestamp.toISOString()})`,
  );
  const { count: persisted } = await prisma.blobStorageIntegration.updateMany({
    where: whereOwnedByRun(run),
    data: {
      runStartedAt: null,
      // A never-synced export runs at every scheduler run, so it is next due
      // once its window has data rather than a full interval later.
      nextSyncAt: getNextBlobExportSyncAt(
        window.minTimestamp,
        lastSyncAt === null
          ? BLOB_STORAGE_SCHEDULER_INTERVAL_MS
          : window.frequencyIntervalMs,
      ),
      ...(isExportCaughtUp({ lastSyncAt, runStartTime })
        ? { backfill: false }
        : {}),
    },
  });
  if (persisted > 0) {
    await clearLastErrorRecordedBefore(target.integrationId, runStartTime);
  }
};

// KMS SSE is not supported for this integration.
type BlobStorageConnectionConfig = {
  bucketName: string;
  endpoint: string | null;
  region: string;
  accessKeyId: string | undefined;
  secretAccessKey: string | undefined;
  // IAM role auth; replaces the access keys when set.
  credentials?: ReturnType<typeof createBlobStorageRoleCredentials>;
  forcePathStyle?: boolean;
  type: BlobStorageIntegrationType;
};

const createBlobStorageService = (
  config: BlobStorageConnectionConfig,
): StorageService => {
  const useGoogleCloudStorage =
    config.type === BlobStorageIntegrationType.GOOGLE_CLOUD_STORAGE;
  // GCS: a stored secret is the customer's service account JSON key; none means
  // default credentials (the deployment identity).
  const gcsServiceAccountKey = useGoogleCloudStorage
    ? config.secretAccessKey
    : undefined;
  if (useGoogleCloudStorage && !gcsServiceAccountKey) {
    // Re-checked per run so removing a bucket from the allowlist stops keyless
    // exports that were saved while it was allowed.
    assertGcsBlobStorageBucketAllowed(config.bucketName);
  }
  // The GCS client treats a non-JSON string as a key *file path*; a customer
  // secret must never be read as one.
  if (gcsServiceAccountKey && !gcsServiceAccountKey.trim().startsWith("{")) {
    // Named so classifyCustomerFault disables the integration instead of retrying.
    throw Object.assign(
      new Error("GCS credentials must be a service account JSON key"),
      { name: "InvalidGcsServiceAccountKey" },
    );
  }
  const keys = useGoogleCloudStorage
    ? undefined
    : storageKeys(config.accessKeyId, config.secretAccessKey);
  return StorageServiceFactory.getInstance({
    credentials: config.credentials
      ? { type: "role", provider: config.credentials }
      : keys,
    bucketName: config.bucketName,
    endpoint: config.endpoint ?? undefined,
    region: config.region,
    forcePathStyle: config.forcePathStyle ?? false,
    awsSse: undefined,
    awsSseKmsKeyId: undefined,
    useAzureBlob: config.type === BlobStorageIntegrationType.AZURE_BLOB_STORAGE,
    // Undefined → ADC (the deployment's own identity), allowlist-gated above.
    useGoogleCloudStorage,
    googleCloudCredentials: gcsServiceAccountKey,
    useOCIObjectStorage: false, // Not supported in blob storage integration
    connectionValidation: blobStorageEndpointConnectionValidationOptions(),
    sendContentMd5: true,
  });
};

/**
 * Validates the stored endpoint and opens the customer storage of a run, with
 * the integration's export tuning. `orgId` is the organization that owns the
 * export, for role credentials.
 */
export const openBlobExportStorage = async ({
  integration,
  owner,
  orgId,
}: {
  integration: BlobStorageIntegration;
  owner: BlobExportOwner;
  orgId: string;
}) => {
  // Fails the run on a disallowed stored endpoint; StorageService still
  // validates each SDK connection against DNS rebinding.
  if (integration.endpoint) {
    await validateBlobStorageEndpoint(integration.endpoint);
    await validateBlobStorageBucketHost(integration);
  }

  // Per-integration export tuning (set via DB directly; no UI/tRPC write
  // path). Malformed/absent column resolves to defaults — never throws.
  const { resolved: exportTuning, warnings: exportTuningWarnings } =
    resolveBlobExportTuning(integration.exportTuning, {
      partSizeBytes: DEFAULT_BLOB_EXPORT_PART_SIZE_BYTES,
    });
  for (const warning of exportTuningWarnings) {
    logger.warn(
      `[BLOB INTEGRATION] exportTuning for ${describeBlobExportOwner(owner)}: ${warning}`,
    );
  }

  const usesRole = integration.authType === StorageIntegrationAuthType.ROLE_ARN;
  // One client per run, shared by all table uploads and the manifest write.
  const storageService = createBlobStorageService({
    bucketName: integration.bucketName,
    endpoint: integration.endpoint,
    region: integration.region || "auto",
    accessKeyId: usesRole ? undefined : integration.accessKeyId || undefined,
    secretAccessKey:
      !usesRole && integration.secretAccessKey
        ? decrypt(integration.secretAccessKey)
        : undefined,
    credentials: usesRole
      ? createBlobStorageRoleCredentials({
          ...integration,
          projectId: isProjectOwner(owner) ? owner.projectId : undefined,
          orgId,
        })
      : undefined,
    forcePathStyle: integration.forcePathStyle || undefined,
    type: integration.type,
  });

  return { storageService, exportTuning };
};

// Small JSON body, so single-shot uploadFile instead of the buffered multipart
// path the table streams use.
export const writeBlobExportManifest = async ({
  storageService,
  prefix,
  owner,
  exportSource,
  window,
  files,
}: {
  storageService: StorageService;
  prefix?: string;
  owner: BlobExportOwner;
  exportSource: string;
  window: BlobExportWindow;
  files: BlobExportManifestFile[];
}): Promise<void> => {
  const ownerFields = getBlobExportOwnerFields(owner);
  const manifest = buildBlobExportManifest({
    ...ownerFields,
    exportSource,
    minTimestamp: window.minTimestamp,
    maxTimestamp: window.maxTimestamp,
    createdAt: new Date(),
    files,
  });
  const key = buildBlobExportManifestKey({
    ...ownerFields,
    prefix,
    maxTimestamp: window.maxTimestamp,
  });

  await storageService.uploadFile({
    fileName: key,
    fileType: "application/json; charset=utf-8",
    // Trailing newline for POSIX-friendly shell tooling.
    data: JSON.stringify(manifest, null, 2) + "\n",
  });

  logger.info(
    `[BLOB INTEGRATION] Wrote run manifest for ${describeBlobExportOwner(owner)}: ` +
      `key=${key} files=${manifest.files.length} tables=${manifest.tables.join(",")}`,
  );
};

/**
 * Records a successful run. While catching up, the next window is due at once
 * and its job is queued right away.
 */
export const completeBlobExportRun = async (
  run: BlobExportRun,
  window: BlobExportWindow,
): Promise<void> => {
  const { target, runStartTime } = run;
  const subject = describeBlobExportOwner(target);
  const { maxTimestamp } = window;
  const caughtUp = isBlobExportWindowCaughtUp(window);
  const nextSyncAt = caughtUp
    ? getNextBlobExportSyncAt(maxTimestamp, window.frequencyIntervalMs)
    : new Date();
  logger.info(
    caughtUp
      ? `[BLOB INTEGRATION] Caught up with exports for ${subject}. Next sync at ${nextSyncAt.toISOString()}`
      : `[BLOB INTEGRATION] Still catching up for ${subject}. Scheduling next chunk immediately (processed up to ${maxTimestamp.toISOString()})`,
  );

  const { count: persisted } = await prisma.blobStorageIntegration.updateMany({
    where: whereOwnedByRun(run),
    data: {
      lastSyncAt: maxTimestamp,
      nextSyncAt,
      runStartedAt: null,
      ...(isExportCaughtUp({ lastSyncAt: maxTimestamp, runStartTime })
        ? { backfill: false }
        : {}),
    },
  });
  if (persisted === 0) {
    logger.info(
      `[BLOB INTEGRATION] Blob storage integration for ${subject} was reset, claimed by another run or deleted during the run; dropping obsolete job after successful export`,
    );
    return;
  }
  await clearLastErrorRecordedBefore(target.integrationId, runStartTime);

  if (!caughtUp) {
    const queue = BlobStorageIntegrationProcessingQueue.getInstance();
    if (queue) {
      const job = buildBlobExportJob(target, maxTimestamp.toISOString());
      await queue.add(job.name, job.data, job.opts);
      logger.info(
        `[BLOB INTEGRATION] Queued next catch-up chunk for ${subject} with jobId ${job.opts.jobId}`,
      );
    }
  }

  logger.info(
    `[BLOB INTEGRATION] Successfully processed blob storage integration for ${subject}`,
  );
};

/**
 * Records a failed run and decides how the job ends: resolves when retrying
 * cannot help (the integration was deleted or disabled), throws otherwise.
 * `disabledMessage` is the notification when a customer fault disables the
 * integration; it receives the project or organization name.
 */
export const handleBlobExportRunFailure = async ({
  target,
  job,
  error,
  disabledMessage,
}: {
  target: BlobExportTarget;
  job: Job;
  error: unknown;
  disabledMessage: (name: string) => string;
}): Promise<void> => {
  const subject = describeBlobExportOwner(target);

  // A shutdown abort is not an export failure: record nothing and notify no
  // one. The processor re-queues the job; lastSyncAt did not advance, so the
  // re-run exports the same window.
  if (getBlobExportShutdownSignal().aborted) {
    throw error;
  }

  // The window is too large for the part size and no retry can shrink it, so
  // fail now instead of spending BullMQ's remaining attempts.
  if (isMultipartPartLimitError(error)) {
    // Keeps the watermark and enabled (not a customer fault). update, not
    // updateMany, so the notification below sees the post-write enabled state.
    let integration;
    try {
      integration = await prisma.blobStorageIntegration.update({
        where: { id: target.integrationId },
        data: { runStartedAt: null },
      });
      await setLastError(
        target.integrationId,
        BLOB_EXPORT_PART_LIMIT_ERROR_MESSAGE,
      );
    } catch (persistError) {
      if (isRecordNotFoundError(persistError)) {
        logger.info(
          `[BLOB INTEGRATION] Blob storage integration for ${subject} was deleted before the part-limit failure could be recorded; dropping obsolete job`,
        );
        return;
      }
      throw persistError;
    }

    // Every scheduled run retries this window, so the notification cooldown
    // caps the alerts. Skipped if the user disabled the integration mid-run.
    if (integration.enabled) {
      await notifyBlobStorageExportFailed(target);
    }

    logger.error(
      `[BLOB INTEGRATION] Blob storage export for ${subject} exceeded the multipart part-count limit; failing terminally without retry: ${errorChainText(error)}`,
    );
    // UnrecoverableError so BullMQ fails the job now instead of retrying.
    throw new UnrecoverableError(BLOB_EXPORT_PART_LIMIT_ERROR_MESSAGE);
  }

  const errorMessage = extractStorageErrorMessage(error);

  const isFinalAttempt = isFinalBullmqAttempt(job, error);
  // Defined => disable, on the first occurrence: a config fault cannot succeed
  // on a retry, and the failures metric counts every failed attempt.
  const customerFaultReason = classifyCustomerFault(error);

  const outcome = await recordTerminalExportError({
    target,
    errorMessage,
    disableReason: customerFaultReason,
  });

  switch (outcome.kind) {
    case "integration-deleted":
      return; // obsolete job: complete it rather than fail it
    case "disabled-by-us":
      // Awaited: the integration is now off, so the scheduler never revisits
      // it and nothing would carry an interrupted dispatch.
      await notifyBlobStorageExportFailed(target, { disabledMessage });
      return; // resolving is the point; a throw would light the monitor
    case "lost-disable-race":
      return; // the winner sent the terminal email
    case "error-recorded":
      // Skipped once the integration is off: "will retry at the next
      // scheduled export" is no longer true. Not awaited: this path rethrows,
      // so the job is about to fail and be retried regardless.
      if (isFinalAttempt && outcome.stillEnabled) {
        notifyBlobStorageExportFailed(target);
      }
      break;
    case "persist-failed":
      // Nothing was written, so we cannot claim the fault is handled: retry
      // and reclassify. No email — "will retry" is all we could honestly say.
      break;
    // A plain switch over a union is not exhaustiveness-checked; the never
    // assignment below is what makes a missing case fail to compile.
    default: {
      const _exhaustiveCheck: never = outcome;
      throw new Error(
        `Unhandled terminal export outcome: ${JSON.stringify(_exhaustiveCheck)}`,
      );
    }
  }

  const chain = errorChainText(error);
  logger.error(
    `[BLOB INTEGRATION] Error processing blob storage integration for ${subject}: ${chain}`,
    error instanceof Error ? { stack: error.stack } : {},
  );
  const rethrown = new Error(chain, { cause: error });
  // Keeps the original stack so BullMQ shows the real failure site.
  if (error instanceof Error) rethrown.stack = error.stack;
  throw rethrown;
};
