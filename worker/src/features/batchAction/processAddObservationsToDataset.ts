import { z } from "zod";
import { logger, traceException } from "@langfuse/shared/src/server";
import { prisma, Prisma } from "@langfuse/shared/src/db";
import { createManyDatasetItems } from "@langfuse/shared/src/server";
import {
  applyFullMapping,
  BatchActionStatus,
  type ObservationAddToDatasetConfig,
  type MappingError,
} from "@langfuse/shared";

// Chunk size for batch processing. Smaller than the default 1000 because:
// 1. Each observation requires JSON path evaluation and mapping transformation
// 2. Dataset item validation with schema checking is CPU-intensive
// 3. Smaller chunks provide more frequent progress updates to the UI
const CHUNK_SIZE = 100;
const MAX_ERROR_LOG_LINES = 20;
// Validation and media lookups run inside the chunk's transaction, so allow
// more than Prisma's 5s default.
const CHUNK_TRANSACTION_TIMEOUT_MS = 30_000;

/** The last observation id whose chunk is committed. Chunks run in id order. */
const AddToDatasetCursorSchema = z.object({ observationId: z.string() });
type AddToDatasetCursor = z.infer<typeof AddToDatasetCursorSchema>;

type ObservationForMapping = {
  id: string;
  traceId: string;
  input: unknown;
  output: unknown;
  metadata: unknown;
};

type ChunkResult = { processed: number; failed: number; errors: string[] };

type MappedChunk = {
  items: Array<{
    datasetId: string;
    input: unknown;
    expectedOutput: unknown;
    metadata: unknown;
    sourceTraceId: string;
    sourceObservationId: string;
  }>;
  mappingFailedCount: number;
  mappingErrors: string[];
};

/** Another attempt of the same job advanced the cursor first. */
class ProgressConflictError extends Error {}

function formatMappingErrors(
  observationId: string,
  errors: MappingError[],
): string {
  const details = errors.map((e) => e.message).join("; ");
  return `Observation ${observationId}: Mapping failed - ${details}`;
}

function mapChunk(params: {
  datasetId: string;
  mapping: ObservationAddToDatasetConfig["mapping"];
  observations: ObservationForMapping[];
}): MappedChunk {
  const { datasetId, mapping, observations } = params;
  const chunk: MappedChunk = {
    items: [],
    mappingFailedCount: 0,
    mappingErrors: [],
  };

  for (const obs of observations) {
    const mapped = applyFullMapping({
      observation: {
        input: obs.input,
        output: obs.output,
        metadata: obs.metadata,
      },
      mapping,
    });

    if (mapped.errors.length > 0) {
      chunk.mappingFailedCount++;
      chunk.mappingErrors.push(formatMappingErrors(obs.id, mapped.errors));
      continue;
    }

    chunk.items.push({
      datasetId,
      input: mapped.input,
      expectedOutput: mapped.expectedOutput ?? undefined,
      metadata: mapped.metadata ?? undefined,
      sourceTraceId: obs.traceId,
      sourceObservationId: obs.id,
    });
  }

  return chunk;
}

async function insertChunk(params: {
  projectId: string;
  chunk: MappedChunk;
  tx: Prisma.TransactionClient;
}): Promise<ChunkResult> {
  const { projectId, chunk, tx } = params;
  const { items, mappingFailedCount, mappingErrors } = chunk;

  if (items.length === 0) {
    return {
      processed: 0,
      failed: mappingFailedCount,
      errors: mappingErrors,
    };
  }

  const result = await createManyDatasetItems({
    projectId,
    items,
    normalizeOpts: { sanitizeControlChars: true },
    validateOpts: { normalizeUndefinedToNull: true },
    allowPartialSuccess: true, // Allow partial success for bulk operations
    tx,
  });

  const validationErrors = (result.validationErrors ?? []).map(
    (e) =>
      `Item ${e.itemIndex}: ${e.field} - ${e.errors.map((err) => err.message).join(", ")}`,
  );

  if (!result.success) {
    // All items failed
    return {
      processed: 0,
      failed: items.length + mappingFailedCount,
      errors: [...mappingErrors, ...validationErrors],
    };
  }

  // Success (possibly partial)
  return {
    processed: result.successCount,
    failed: result.failedCount + mappingFailedCount,
    errors: [...mappingErrors, ...validationErrors],
  };
}

/**
 * Adds the streamed observations to the dataset in chunks. Each chunk's items
 * commit in one transaction with the cursor and counts, so a retried job
 * continues behind the last committed chunk instead of inserting it again.
 */
export async function processAddObservationsToDataset(params: {
  projectId: string;
  batchActionId: string;
  config: ObservationAddToDatasetConfig;
  openObservationStream: () => Promise<AsyncIterable<ObservationForMapping>>;
}): Promise<void> {
  const { projectId, batchActionId, config, openObservationStream } = params;
  const { datasetId, mapping } = config;
  const where = { id: batchActionId, projectId };

  const resumeState = await startOrResume(where);
  if (!resumeState) return;
  let { cursor, processedCount, failedCount, errors } = resumeState;
  const resumed = cursor !== undefined;

  const pending = await readPendingObservations({
    openObservationStream,
    after: cursor,
  });
  const totalCount = processedCount + failedCount + pending.length;
  await prisma.batchAction.update({ where, data: { totalCount } });

  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    const observations = pending.slice(i, i + CHUNK_SIZE);
    const chunk = mapChunk({ datasetId, mapping, observations });
    const nextCursor: AddToDatasetCursor = {
      observationId: observations[observations.length - 1].id,
    };

    // Only moves the cursor on from where this attempt last left it, so two
    // attempts running at once cannot both commit the same chunk.
    const commitProgress = async (
      client: Prisma.TransactionClient,
      result: ChunkResult,
    ) => {
      const next = {
        processedCount: processedCount + result.processed,
        failedCount: failedCount + result.failed,
        errors: [...errors, ...result.errors].slice(0, MAX_ERROR_LOG_LINES),
      };
      const { count } = await client.batchAction.updateMany({
        where: {
          ...where,
          cursor: { equals: cursor ?? Prisma.DbNull },
        },
        data: {
          processedCount: next.processedCount,
          failedCount: next.failedCount,
          // Until the final summary, `log` holds the raw error lines.
          log: next.errors.length > 0 ? next.errors.join("\n") : null,
          cursor: nextCursor,
        },
      });
      if (count !== 1) {
        throw new ProgressConflictError(
          `Batch action ${batchActionId} progressed in another attempt`,
        );
      }
      return next;
    };

    let progress: Awaited<ReturnType<typeof commitProgress>>;
    try {
      progress = await prisma.$transaction(
        async (tx) =>
          commitProgress(tx, await insertChunk({ projectId, chunk, tx })),
        { timeout: CHUNK_TRANSACTION_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof ProgressConflictError) throw error;

      // The transaction rolled back, so none of the chunk's items exist.
      logger.error("Failed to create dataset items in chunk", error);
      traceException(error);
      progress = await commitProgress(prisma, {
        processed: 0,
        failed: chunk.items.length + chunk.mappingFailedCount,
        errors: [
          ...chunk.mappingErrors,
          `Failed to create chunk: ${error instanceof Error ? error.message : "Unknown error"}`,
        ],
      });
    }

    ({ processedCount, failedCount, errors } = progress);
    cursor = nextCursor;
  }

  // Determine final status
  const finalStatus = (() => {
    if (failedCount === 0) {
      return BatchActionStatus.Completed;
    }
    if (processedCount === 0) {
      return BatchActionStatus.Failed;
    }
    return BatchActionStatus.Partial;
  })();

  // Aggregate error summary
  const errorSummary =
    errors.length > 0
      ? `${failedCount} items failed validation. Sample errors:\n${errors.join("\n")}`
      : null;

  await prisma.batchAction.update({
    where,
    data: {
      status: finalStatus,
      finishedAt: new Date(),
      totalCount,
      processedCount,
      failedCount,
      log: errorSummary,
    },
  });

  logger.info(`Completed observation-add-to-dataset action ${batchActionId}`, {
    totalCount,
    processed: processedCount,
    failed: failedCount,
    finalStatus,
    resumed,
  });
}

/**
 * Reads the selection in observation id order, without duplicate ids and
 * without the observations at or before `after`.
 */
async function readPendingObservations(params: {
  openObservationStream: () => Promise<AsyncIterable<ObservationForMapping>>;
  after: AddToDatasetCursor | undefined;
}): Promise<ObservationForMapping[]> {
  const { openObservationStream, after } = params;
  const observationsById = new Map<string, ObservationForMapping>();

  for await (const record of await openObservationStream()) {
    if (!record?.id || observationsById.has(record.id)) continue;
    if (after && record.id <= after.observationId) continue;

    observationsById.set(record.id, {
      id: record.id,
      traceId: record.traceId,
      input: record.input,
      output: record.output,
      metadata: record.metadata,
    });
  }

  return [...observationsById.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

const FINISHED_STATUSES: string[] = [
  BatchActionStatus.Completed,
  BatchActionStatus.Partial,
  BatchActionStatus.Failed,
];

/**
 * Marks the action Processing and returns the progress to continue from: the
 * stored checkpoint when one exists, nothing otherwise. Returns null for an
 * action that already finished, because dead-letter retries replay failed
 * jobs and a finished action must stay as it is.
 */
async function startOrResume(where: { id: string; projectId: string }) {
  const checkpoint = await prisma.batchAction.findUniqueOrThrow({
    where,
    select: {
      status: true,
      cursor: true,
      processedCount: true,
      failedCount: true,
      log: true,
    },
  });
  if (FINISHED_STATUSES.includes(checkpoint.status)) return null;

  const resumeCursor = AddToDatasetCursorSchema.safeParse(checkpoint.cursor);
  if (!resumeCursor.success) {
    await prisma.batchAction.update({
      where,
      data: {
        status: BatchActionStatus.Processing,
        processedCount: 0,
        failedCount: 0,
        log: null,
        cursor: Prisma.DbNull,
      },
    });
    return {
      cursor: undefined,
      processedCount: 0,
      failedCount: 0,
      errors: [] as string[],
    };
  }

  await prisma.batchAction.update({
    where,
    data: { status: BatchActionStatus.Processing },
  });
  return {
    cursor: resumeCursor.data as AddToDatasetCursor | undefined,
    processedCount: checkpoint.processedCount ?? 0,
    failedCount: checkpoint.failedCount ?? 0,
    errors: checkpoint.log ? checkpoint.log.split("\n") : [],
  };
}
