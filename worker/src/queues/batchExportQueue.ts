/* eslint-disable @typescript-eslint/no-use-before-define */
import { DelayedError, Job, UnrecoverableError } from "bullmq";

import {
  BatchExportStatus,
  InvalidRequestError,
  LangfuseNotFoundError,
  ServiceUnavailableError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";

import { SpanKind } from "@opentelemetry/api";
import {
  ClickHouseResourceError,
  getActiveTraceId,
  instrumentAsync,
  traceException,
  logger,
} from "@langfuse/shared/src/server";
import { QueueName, TQueueJobTypes } from "@langfuse/shared/src/server";
import {
  BatchExportUserBusyError,
  handleBatchExportJob,
} from "../features/batchExport/handleBatchExportJob";
import { findInCauseChain } from "../features/batchExport/findInCauseChain";

const USER_BUSY_RETRY_DELAY_MS = 30_000;

const BATCH_EXPORT_STORAGE_UNAVAILABLE_MESSAGE =
  "The export storage is temporarily unavailable.";

/**
 * Server-side kills of this query alone: TIMEOUT_EXCEEDED and the per-query
 * MEMORY_LIMIT_EXCEEDED, in both the older and newer ClickHouse wording.
 * ClickHouse words TIMEOUT_EXCEEDED either as "elapsed X ms, maximum: Y ms"
 * or as "maximum: Y ms" alone.
 * Client/socket timeouts and total, per-user or overcommit memory kills depend
 * on concurrent load and stay retryable.
 */
const QUERY_BOUND_RESOURCE_ERROR_PATTERNS: Partial<
  Record<ClickHouseResourceError["errorType"], RegExp>
> = {
  TIMEOUT: /\btimeout exceeded: (?:elapsed|maximum)\b/i,
  MEMORY_LIMIT:
    /memory limit \(for query\) exceeded|\(for query\) memory limit exceeded/i,
};

export const batchExportQueueProcessor = (
  job: Job<TQueueJobTypes[QueueName.BatchExport]>,
) =>
  instrumentAsync(
    {
      name: "process batch-export",
      startNewTrace: true,
      spanKind: SpanKind.CONSUMER,
    },
    () => processBatchExportJob(job),
  );

const processBatchExportJob = async (
  job: Job<TQueueJobTypes[QueueName.BatchExport]>,
) => {
  try {
    logger.info("[BATCH EXPORT] Executing Batch Export Job", job.data.payload);
    await handleBatchExportJob(job.data.payload);

    logger.info("[BATCH EXPORT] Finished Batch Export Job", job.data.payload);

    return true;
  } catch (e) {
    if (e instanceof BatchExportUserBusyError) {
      logger.info(`[BATCH EXPORT] ${e.message}`);
      await job.moveToDelayed(Date.now() + USER_BUSY_RETRY_DELAY_MS, job.token);
      throw new DelayedError();
    }
    if (e instanceof LangfuseNotFoundError) {
      logger.warn(
        `[BATCH EXPORT] Batch export ${job.data.payload.batchExportId} not found. Job will be skipped.`,
      );
      return true;
    }
    // A retry reruns the identical query, so it would hit the same limit again.
    const isQueryBoundResourceError = hasQueryBoundResourceErrorCause(e);
    // A retry resends the same invalid request, so it would fail the same way.
    const isUnrecoverable =
      isQueryBoundResourceError || e instanceof InvalidRequestError;

    await prisma.batchExport.update({
      where: {
        id: job.data.payload.batchExportId,
        projectId: job.data.payload.projectId,
      },
      data: {
        status: BatchExportStatus.FAILED,
        finishedAt: new Date(),
        log: withTraceReference(
          getDisplayError(e, isQueryBoundResourceError),
          getActiveTraceId(),
        ),
      },
    });

    logger.error(
      `[BATCH EXPORT] Failed Batch Export job for id ${job.data.payload.batchExportId} and project id ${job.data.payload.projectId}`,
      e,
    );
    traceException(e);
    if (isUnrecoverable) {
      throw new UnrecoverableError(e instanceof Error ? e.message : String(e));
    }
    throw e;
  }
};

/** Searches the whole cause chain, since the handler wraps read-stream failures. */
const hasQueryBoundResourceErrorCause = (error: unknown): boolean =>
  findInCauseChain(
    error,
    (link) =>
      ClickHouseResourceError.is(link) &&
      (QUERY_BOUND_RESOURCE_ERROR_PATTERNS[link.errorType]?.test(
        link.message,
      ) ??
        false),
  ) !== undefined;

/**
 * Users see only messages they can act on; every other failure, including
 * other BaseErrors whose messages describe internals, shows a generic line.
 * Only the top-level error is matched, not its causes.
 */
const getDisplayError = (
  e: unknown,
  isQueryBoundResourceError: boolean,
): string => {
  if (isQueryBoundResourceError)
    return ClickHouseResourceError.ERROR_ADVICE_MESSAGE;
  if (e instanceof InvalidRequestError) return e.message;
  if (e instanceof ServiceUnavailableError)
    return BATCH_EXPORT_STORAGE_UNAVAILABLE_MESSAGE;
  return "An internal error occurred";
};

/** Appends the trace id an admin needs to find the failure in the tracing backend. */
const withTraceReference = (message: string, traceId: string | undefined) =>
  traceId ? `${message} (trace id: ${traceId})` : message;
