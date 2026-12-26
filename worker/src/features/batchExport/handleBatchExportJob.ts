/* eslint-disable @typescript-eslint/no-use-before-define */
import { PassThrough, pipeline, type Readable, Transform } from "stream";
import {
  BATCH_EXPORT_ABANDONED_AFTER_MS,
  BATCH_EXPORT_HEARTBEAT_INTERVAL_MS,
  BatchExportFileFormat,
  BatchExportQuerySchema,
  BatchExportStatus,
  BatchExportTableName,
  type BatchExportQueryType,
  exportOptions,
  type FilterCondition,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { type BatchExport, prisma } from "@langfuse/shared/src/db";
import {
  StorageServiceFactory,
  storageKeys,
  sendBatchExportSuccessEmail,
  prependUtf8Bom,
  streamTransformations,
  type BatchExportJobType,
  logger,
  getCurrentSpan,
  applyCommentFilters,
  type CommentObjectType,
  type PreferredClickhouseService,
} from "@langfuse/shared/src/server";
import { env } from "../../env";
import { isProjectSelected } from "../../utils/projectSelection";
import { getDatabaseReadStreamPaginated } from "../database-read-stream/getDatabaseReadStream";
import { getObservationStream } from "../database-read-stream/observation-stream";
import { getTraceStream } from "../database-read-stream/trace-stream";
import {
  getEventsExportFileStream,
  getEventsStream,
} from "../database-read-stream/event-stream";
import { findInCauseChain } from "./findInCauseChain";

// Map table names to comment object types for preprocessing
const tableToCommentType: Record<string, CommentObjectType | undefined> = {
  traces: "TRACE",
  observations: "OBSERVATION",
  events: "OBSERVATION",
  sessions: "SESSION",
};

const BATCH_EXPORT_CLICKHOUSE_SERVICE: PreferredClickhouseService = "ReadOnly";

/**
 * Whether ClickHouse writes this export's file: an events export of a project
 * not in `LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_DISABLED_PROJECT_IDS`.
 */
const isClickhouseFormattedExport = (
  projectId: string,
  tableName: string,
): boolean =>
  tableName === BatchExportTableName.Events &&
  !isProjectSelected(
    env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_DISABLED_PROJECT_IDS,
    projectId,
  );

/**
 * The export's read stream: file bytes when ClickHouse formats the file,
 * otherwise rows for the JS format transform.
 */
const getExportReadStream = async ({
  readProps,
  fileFormat,
  clickhouseFormatted,
}: {
  readProps: BatchExportQueryType & {
    projectId: string;
    cutoffCreatedAt: Date;
    filter: FilterCondition[];
  };
  fileFormat: BatchExportFileFormat;
  clickhouseFormatted: boolean;
}): Promise<Readable> => {
  if (clickhouseFormatted) {
    return getEventsExportFileStream({ ...readProps, fileFormat });
  }

  switch (readProps.tableName) {
    case BatchExportTableName.Observations:
      return getObservationStream({
        ...readProps,
        fileFormat,
        preferredClickhouseService: BATCH_EXPORT_CLICKHOUSE_SERVICE,
      });
    case BatchExportTableName.Traces:
      return getTraceStream(readProps);
    case BatchExportTableName.Events:
      return getEventsStream(readProps);
    default:
      return getDatabaseReadStreamPaginated({
        ...readProps,
        preferredClickhouseService: BATCH_EXPORT_CLICKHOUSE_SERVICE,
      });
  }
};

/**
 * Checks whether `target` produced `error`, telling a read/transform failure
 * (rethrown by the uploader as its cause) apart from a storage failure that
 * merely aborts the stream as a side effect.
 */
const isCausedBy = (error: unknown, target: unknown): boolean =>
  findInCauseChain(error, (link) => link === target) !== undefined;

/** Thrown when the user already runs an export in the project, to defer the job. */
export class BatchExportUserBusyError extends Error {
  constructor(batchExportId: string) {
    super(
      `User already runs a batch export in this project; deferring ${batchExportId}`,
    );
    this.name = "BatchExportUserBusyError";
  }
}

export const handleBatchExportJob = async (
  batchExportJob: BatchExportJobType,
) => {
  if (env.LANGFUSE_S3_BATCH_EXPORT_ENABLED !== "true") {
    throw new Error(
      "Batch export is not enabled. Configure environment variables to use this feature. See https://langfuse.com/self-hosting/infrastructure/blobstorage#batch-exports for more details.",
    );
  }

  const { projectId, batchExportId } = batchExportJob;

  logger.info(
    `[BATCH EXPORT] Starting batch export for ${projectId} and ${batchExportId}`,
  );

  const span = getCurrentSpan();
  if (span) {
    span.setAttribute(
      "messaging.bullmq.job.input.batchExportId",
      batchExportId,
    );
    span.setAttribute("messaging.bullmq.job.input.projectId", projectId);
  }

  // Get job details from DB
  const jobDetails = await prisma.batchExport.findFirst({
    where: {
      projectId,
      id: batchExportId,
    },
  });

  if (!jobDetails) {
    throw new LangfuseNotFoundError(
      `Job not found for project: ${projectId} and export ${batchExportId}`,
    );
  }

  // Check if the batch export has been cancelled
  if (jobDetails.status === BatchExportStatus.CANCELLED) {
    logger.info(
      `[BATCH EXPORT] Batch export ${batchExportId} has been cancelled. Skipping processing.`,
    );
    return; // Exit early without processing
  }

  // Check if the batch export is older than 30 days
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  if (jobDetails.createdAt < thirtyDaysAgo) {
    // For old exports, mark as failed with an informative message
    const improvedExportMessage =
      "We have improved the batch export feature. Please retry your export to benefit from the latest enhancements.";

    await prisma.batchExport.update({
      where: {
        id: batchExportId,
        projectId,
      },
      data: {
        status: BatchExportStatus.FAILED,
        finishedAt: new Date(),
        log: improvedExportMessage,
      },
    });

    logger.info(
      `[BATCH EXPORT] Batch export ${batchExportId} is older than 30 days. Marked as failed with retry message.`,
    );

    return; // Exit early without processing
  }

  if (jobDetails.status !== BatchExportStatus.QUEUED) {
    logger.warn(
      `[BATCH EXPORT] Job ${batchExportId} has invalid status: ${jobDetails.status}. Retrying anyway.`,
    );
  }

  if (
    !(await claimExportSlot({
      projectId,
      userId: jobDetails.userId,
      batchExportId,
    }))
  ) {
    throw new BatchExportUserBusyError(batchExportId);
  }

  const stopHeartbeat = startExportHeartbeat({ projectId, batchExportId });
  try {
    await runExport({ projectId, batchExportId, jobDetails, span });
  } finally {
    stopHeartbeat();
  }
};

/** Streams the export to blob storage, marks it COMPLETED and emails the user. */
const runExport = async ({
  projectId,
  batchExportId,
  jobDetails,
  span,
}: {
  projectId: string;
  batchExportId: string;
  jobDetails: BatchExport;
  span: ReturnType<typeof getCurrentSpan>;
}) => {
  // Parse query from job
  const parsedQuery = BatchExportQuerySchema.safeParse(jobDetails.query);
  if (!parsedQuery.success) {
    throw new Error(
      `Failed to parse query for ${batchExportId}: ${parsedQuery.error.message}`,
    );
  }

  if (span) {
    span.setAttribute(
      "messaging.bullmq.job.input.query",
      JSON.stringify(parsedQuery.data),
    );
  }

  // Process comment filters before creating stream
  const commentObjectType = tableToCommentType[parsedQuery.data.tableName];
  let processedFilter = parsedQuery.data.filter ?? [];

  if (commentObjectType) {
    const { filterState, hasNoMatches } = await applyCommentFilters({
      filterState: parsedQuery.data.filter ?? [],
      prisma,
      projectId,
      objectType: commentObjectType,
    });

    if (hasNoMatches) {
      // No matching items - complete export with empty results
      logger.info(
        `[BATCH EXPORT] Batch export ${batchExportId}: comment filter matched no items, completing with empty export`,
      );

      // Create an empty stream by using a filter that matches nothing
      processedFilter = [
        {
          type: "stringOptions" as const,
          operator: "any of" as const,
          column: "id",
          value: [],
        },
      ];
    } else {
      processedFilter = filterState;
    }
  }

  const fileFormat = jobDetails.format as BatchExportFileFormat;
  const clickhouseFormatted = isClickhouseFormattedExport(
    projectId,
    parsedQuery.data.tableName,
  );
  span?.setAttribute(
    "batchExport.path",
    clickhouseFormatted ? "clickhouse" : "standard",
  );

  // handle db read stream

  const readProps = {
    projectId,
    cutoffCreatedAt: jobDetails.createdAt,
    ...parsedQuery.data,
    filter: processedFilter,
    rowLimit: Math.min(
      parsedQuery.data.rowLimit ?? env.BATCH_EXPORT_ROW_LIMIT,
      env.BATCH_EXPORT_ROW_LIMIT,
    ),
  };

  const dbReadStream = await getExportReadStream({
    readProps,
    fileFormat,
    clickhouseFormatted,
  });

  // The read/transform pipeline is piped into the buffered uploader below. A
  // mid-stream failure here (e.g. a ClickHouse query timeout) surfaces inside
  // the uploader's try/catch and gets rewrapped as a storage error, so we
  // capture the real cause here to re-attribute it after the upload rejects.
  let readStreamError: unknown = null;
  // Rows for the JS-formatted read; bytes for the ClickHouse-formatted file.
  let rowCount = 0;
  let byteCount = 0;

  const onPipelineDone = (err: NodeJS.ErrnoException | null) => {
    if (err) {
      readStreamError = err;
      logger.error(
        "[BATCH EXPORT] Getting data from DB and transform failed: ",
        err,
      );
    } else {
      logger.info(
        clickhouseFormatted
          ? `[BATCH EXPORT] Batch export ${batchExportId}: completed reading ${byteCount} bytes formatted by ClickHouse`
          : `[BATCH EXPORT] Batch export ${batchExportId}: completed processing ${rowCount} total rows`,
      );
    }
  };

  const fileStream = clickhouseFormatted
    ? pipeline(
        dbReadStream,
        new Transform({
          transform(chunk: Buffer, encoding, callback) {
            byteCount += chunk.length;
            callback(null, chunk);
          },
        }),
        // Same BOM as the standard CSV path, ahead of the bytes ClickHouse wrote.
        fileFormat === BatchExportFileFormat.CSV
          ? prependUtf8Bom()
          : new PassThrough(),
        onPipelineDone,
      )
    : pipeline(
        dbReadStream,
        new Transform({
          objectMode: true,
          transform(chunk, encoding, callback) {
            rowCount++;
            if (rowCount % 5000 === 0) {
              logger.info(
                `[BATCH EXPORT] Batch export ${batchExportId}: processed ${rowCount} rows`,
              );
            }
            callback(null, chunk);
          },
        }),
        streamTransformations[fileFormat](
          // Table exports are downloaded by a user and usually opened in Excel,
          // which needs the BOM to read the file as UTF-8.
          fileFormat === BatchExportFileFormat.CSV ? { bom: true } : undefined,
        ),
        onPipelineDone,
      );

  const fileDate = new Date().getTime();
  const fileExtension = exportOptions[fileFormat].extension;
  const fileName = `${env.LANGFUSE_S3_BATCH_EXPORT_PREFIX}${fileDate}-lf-${parsedQuery.data.tableName}-export-${projectId}.${fileExtension}`;
  const expiresInSeconds =
    env.BATCH_EXPORT_DOWNLOAD_LINK_EXPIRATION_HOURS * 3600;

  // Stream upload results to blob storage
  const bucketName = env.LANGFUSE_S3_BATCH_EXPORT_BUCKET;
  if (!bucketName) {
    throw new Error("No S3 bucket configured for exports.");
  }

  const storageParams = {
    bucketName,
    credentials: storageKeys(
      env.LANGFUSE_S3_BATCH_EXPORT_ACCESS_KEY_ID,
      env.LANGFUSE_S3_BATCH_EXPORT_SECRET_ACCESS_KEY,
    ),
    endpoint: env.LANGFUSE_S3_BATCH_EXPORT_ENDPOINT,
    externalEndpoint: env.LANGFUSE_S3_BATCH_EXPORT_EXTERNAL_ENDPOINT,
    region: env.LANGFUSE_S3_BATCH_EXPORT_REGION,
    forcePathStyle: env.LANGFUSE_S3_BATCH_EXPORT_FORCE_PATH_STYLE === "true",
    awsSse: env.LANGFUSE_S3_BATCH_EXPORT_SSE,
    awsSseKmsKeyId: env.LANGFUSE_S3_BATCH_EXPORT_SSE_KMS_KEY_ID,
  };

  const storageService = StorageServiceFactory.getInstance(storageParams);

  try {
    await storageService.uploadFileBuffered({
      fileName,
      fileType: exportOptions[fileFormat].fileType,
      data: fileStream,
      partSizeBytes: env.BATCH_EXPORT_S3_PART_SIZE_MIB * 1024 * 1024,
    });
  } catch (uploadError) {
    // A read/transform stream failure (ClickHouse/Postgres read or a transform)
    // is piped into the uploader, which rethrows it as the cause of its own
    // error. Surface the real origin only when the upload error's cause chain
    // traces back to that stream error — otherwise a genuine storage failure,
    // which aborts the stream as a side effect and trips readStreamError with an
    // unrelated premature-close, would be mislabeled. Thrown as a plain Error so
    // the customer-facing `log` stays generic and does not leak internals.
    if (readStreamError && isCausedBy(uploadError, readStreamError)) {
      const causeMessage =
        readStreamError instanceof Error
          ? readStreamError.message
          : String(readStreamError);
      throw new Error(
        `[BATCH EXPORT] Reading export data failed: ${causeMessage}`,
        { cause: readStreamError },
      );
    }
    throw uploadError;
  }

  // asAttachment must be explicit: S3 defaults it to true, but GCS and Azure
  // don't — and the web tier's downloadUrl fallback returns this stored URL
  // for same-tab navigation, so without a Content-Disposition header the
  // browser would render the export instead of downloading it.
  const signedUrl = await storageService.getSignedUrl(
    fileName,
    expiresInSeconds,
    true,
  );

  logger.info(`[BATCH EXPORT] Batch export file ${fileName} uploaded`);

  // Update job status
  await prisma.batchExport.update({
    where: {
      id: batchExportId,
      projectId,
    },
    data: {
      status: BatchExportStatus.COMPLETED,
      url: signedUrl,
      finishedAt: new Date(),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    },
  });

  // Send email to user
  const user = await prisma.user.findFirst({
    where: {
      id: jobDetails.userId,
    },
  });

  if (user?.email) {
    // Link to the exports page rather than the signed URL: the page mints a
    // fresh download URL on click, while a URL signed with temporary
    // credentials (e.g. IAM role sessions) can die well before expiresAt.
    const exportsPageUrl = env.NEXTAUTH_URL
      ? `${env.NEXTAUTH_URL}/project/${projectId}/settings/exports`
      : undefined;

    await sendBatchExportSuccessEmail({
      env,
      receiverEmail: user.email,
      downloadLink: exportsPageUrl ?? signedUrl,
      userName: user?.name || "",
      batchExportName: jobDetails.name,
      downloadWindowHours: env.BATCH_EXPORT_DOWNLOAD_LINK_EXPIRATION_HOURS,
    });

    logger.info(
      `[BATCH EXPORT] Batch export with id ${batchExportId} for project ${projectId} successful. Email sent to user ${user.id}`,
    );
  }
};

/** Refreshes a running export's updatedAt until stopped, so it keeps holding its slot. */
const startExportHeartbeat = (params: {
  projectId: string;
  batchExportId: string;
}) => {
  const timer = setInterval(() => {
    touchRunningExport(params).catch((error) =>
      logger.warn(
        `[BATCH EXPORT] Heartbeat failed for ${params.batchExportId}`,
        error,
      ),
    );
  }, BATCH_EXPORT_HEARTBEAT_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};

/** Bumps updatedAt of the export if it is still PROCESSING. */
/** @internal */
export const touchRunningExport = ({
  projectId,
  batchExportId,
}: {
  projectId: string;
  batchExportId: string;
}) =>
  prisma.batchExport.updateMany({
    where: {
      id: batchExportId,
      projectId,
      status: BatchExportStatus.PROCESSING,
    },
    data: { updatedAt: new Date() },
  });

/** Claims the user's per-project export slot, serialized across workers by an advisory lock. */
/** @internal */
export const claimExportSlot = async ({
  projectId,
  userId,
  batchExportId,
}: {
  projectId: string;
  userId: string;
  batchExportId: string;
}): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`batch-export:${projectId}:${userId}`}, 0))`;

    const running = await tx.batchExport.count({
      where: {
        projectId,
        userId,
        id: { not: batchExportId },
        status: BatchExportStatus.PROCESSING,
        updatedAt: {
          gte: new Date(Date.now() - BATCH_EXPORT_ABANDONED_AFTER_MS),
        },
      },
    });
    if (running > 0) return false;

    await tx.batchExport.update({
      where: { id: batchExportId, projectId },
      data: { status: BatchExportStatus.PROCESSING },
    });
    return true;
  });
