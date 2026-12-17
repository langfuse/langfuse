import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  clickhouseClient,
  ClickhouseClientType,
  getCurrentSpan,
  recordDistribution,
  recordGauge,
  recordHistogram,
  recordIncrement,
  buildClickHouseLogComment,
  shadowRunContext,
} from "@langfuse/shared/src/server";
import { context as otelContext } from "@opentelemetry/api";

import type { PreparedEvent } from "@langfuse/native";

import { env } from "../../env";
import { logger } from "@langfuse/shared/src/server";
import { instrumentAsync } from "@langfuse/shared/src/server";
import { backOff } from "exponential-backoff";
import {
  insertJsonRowsStreamed,
  jsonWriteStrategyFactory,
  nativeTestWriteStrategyFactory,
  nativeWriteStrategyFactory,
  type ClickhouseWriteStrategy,
  type ClickhouseWriteStrategyFactory,
} from "./writeStrategies";
import { clampDecimal64Fields, truncateOversizedRecord } from "./jsonRecords";
import { TableName, type RecordInsertType } from "./types";
import { classifyJobFailure } from "../../queues/jobFailureReason";
export { TableName } from "./types";

const MULTI_PROJECT_LOG_COMMENT_PROJECT_ID = "MULTI_PROJECT";

function isRetryableClickhouseInsertError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const errorMessage = (error as Error).message?.toLowerCase() || "";

  // Socket hang up and client-side request timeouts ("Timeout error." from
  // @clickhouse/client when request_timeout elapses) are transient: a retry
  // opens a fresh connection that can land on a healthy replica.
  return (
    errorMessage.includes("socket hang up") ||
    errorMessage.includes("timeout error")
  );
}

const DATA_REJECTION_ERROR_TYPES = new Set([
  "INCORRECT_DATA",
  "TYPE_MISMATCH",
  "TOO_LARGE_STRING_SIZE",
]);

/**
 * Whether ClickHouse rejected an insert because of the rows it was sent, so
 * sending the same rows again fails the same way. Transport failures and
 * server-side capacity errors are not data rejections.
 */
export function isClickhouseDataRejectionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const type = (error as { type?: unknown }).type;
  return (
    typeof type === "string" &&
    (type.startsWith("CANNOT_PARSE_") || DATA_REJECTION_ERROR_TYPES.has(type))
  );
}

export class ClickhouseWriter<
  PayloadMap extends WriterPayloadMap = JsonWriterPayloadMap,
> {
  private static instance: ClickhouseWriter<JsonWriterPayloadMap> | null = null;
  private static nativeInstance: ClickhouseWriter<NativeWriterPayloadMap> | null =
    null;
  private static nativeTestInstance: ClickhouseWriter<NativeTestWriterPayloadMap> | null =
    null;
  private client: ClickhouseClientType | null;
  private readonly strategyFactory: ClickhouseWriteStrategyFactory<
    PayloadMap[TableName]
  >;
  private readonly allowedTable: TableName | undefined;
  private readonly logger: typeof logger;
  private readonly logPrefix: string;
  private readonly activeFlushes = new Set<Promise<void>>();
  batchSize: number;
  writeInterval: number;
  maxAttempts: number;
  queue: ClickhouseQueue<PayloadMap>;

  isIntervalFlushInProgress: boolean;
  intervalId: NodeJS.Timeout | null = null;

  private constructor(
    client: ClickhouseClientType | undefined,
    strategyFactory: ClickhouseWriteStrategyFactory<PayloadMap[TableName]>,
    allowedTable?: TableName,
  ) {
    this.client = client ?? null;
    this.strategyFactory = strategyFactory;
    this.allowedTable = allowedTable;
    this.logger = logger.child({ format: strategyFactory.format });
    this.logPrefix =
      strategyFactory.format === "json" ? "" : `[${strategyFactory.format}] `;
    this.batchSize = env.LANGFUSE_INGESTION_CLICKHOUSE_WRITE_BATCH_SIZE;
    this.writeInterval = env.LANGFUSE_INGESTION_CLICKHOUSE_WRITE_INTERVAL_MS;
    this.maxAttempts = env.LANGFUSE_INGESTION_CLICKHOUSE_MAX_ATTEMPTS;

    this.isIntervalFlushInProgress = false;

    this.queue = {
      [TableName.Traces]: [],
      [TableName.TracesNull]: [],
      [TableName.Scores]: [],
      [TableName.Observations]: [],
      [TableName.ObservationsBatchStaging]: [],
      [TableName.BlobStorageFileLog]: [],
      [TableName.DatasetRunItems]: [],
      [TableName.EventsFull]: [],
      [TableName.EventsNativeTest]: [],
      [TableName.TopicFacetSummaries]: [],
      [TableName.TopicAssignments]: [],
    };

    this.start();
  }

  /** Get the singleton JSON writer. A supplied client replaces the current client. */
  public static getInstance(
    client?: ClickhouseClientType,
  ): ClickhouseWriter<JsonWriterPayloadMap> {
    let instance = ClickhouseWriter.instance;
    if (!instance) {
      instance = new ClickhouseWriter<JsonWriterPayloadMap>(
        client,
        jsonWriteStrategyFactory,
      );
      ClickhouseWriter.instance = instance;
    } else if (client) {
      instance.client = client;
    }
    return instance;
  }

  /** Get the singleton Native writer, which accepts only prepared events for events_full. */
  public static getNativeInstance(
    client?: ClickhouseClientType,
  ): ClickhouseWriter<NativeWriterPayloadMap> {
    let instance = ClickhouseWriter.nativeInstance;
    if (!instance) {
      instance = new ClickhouseWriter<NativeWriterPayloadMap>(
        client,
        nativeWriteStrategyFactory,
        TableName.EventsFull,
      );
      ClickhouseWriter.nativeInstance = instance;
    } else if (client) {
      instance.client = client;
    }
    return instance;
  }

  /**
   * Get the singleton writer of the Rust shadow run. It accepts prepared events
   * for events_native_test only, so it can never insert into events_full. Its
   * flushes run under a shadow context, whichever caller creates or stops it.
   */
  public static getNativeTestInstance(
    client?: ClickhouseClientType,
  ): ClickhouseWriter<NativeTestWriterPayloadMap> {
    let instance = ClickhouseWriter.nativeTestInstance;
    if (!instance) {
      instance = otelContext.with(
        shadowRunContext("otel-rust-shadow-writer"),
        () =>
          new ClickhouseWriter<NativeTestWriterPayloadMap>(
            client,
            nativeTestWriteStrategyFactory,
            TableName.EventsNativeTest,
          ),
      );
      ClickhouseWriter.nativeTestInstance = instance;
    } else if (client) {
      instance.client = client;
    }
    return instance;
  }

  /** Stop every writer instance created in this process. */
  public static async shutdownAll(): Promise<void> {
    await Promise.all([
      ClickhouseWriter.instance?.shutdown(),
      ClickhouseWriter.nativeInstance?.shutdown(),
      otelContext.with(shadowRunContext("otel-rust-shadow-writer"), () =>
        ClickhouseWriter.nativeTestInstance?.shutdown(),
      ),
    ]);
    ClickhouseWriter.instance = null;
    ClickhouseWriter.nativeInstance = null;
    ClickhouseWriter.nativeTestInstance = null;
  }

  private start() {
    this.logger.info(
      `${this.logPrefix}Starting ClickhouseWriter. Max interval: ${this.writeInterval} ms, Max batch size: ${this.batchSize}`,
    );

    this.intervalId = setInterval(() => {
      if (this.isIntervalFlushInProgress) return;

      this.isIntervalFlushInProgress = true;

      this.flushAll().finally(() => {
        this.isIntervalFlushInProgress = false;
      });
    }, this.writeInterval);
  }

  public async shutdown(): Promise<void> {
    this.logger.info(`${this.logPrefix}Shutting down ClickhouseWriter...`);

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    while (this.activeFlushes.size > 0) {
      await Promise.all([...this.activeFlushes]);
    }

    await this.flushAll(true);

    this.logger.info(`${this.logPrefix}ClickhouseWriter shutdown complete.`);
  }

  public async flushAll(fullQueue = false) {
    const tables = this.allowedTable
      ? [this.allowedTable]
      : Object.values(TableName);
    return this.trackActiveFlush(
      instrumentAsync(
        {
          name: "write-to-clickhouse",
        },
        async (span) => {
          span.setAttribute("format", this.strategyFactory.format);
          recordIncrement("langfuse.queue.clickhouse_writer.request", 1, {
            format: this.strategyFactory.format,
          });
          await Promise.all(
            tables.map((table) => this.flush(table, fullQueue)),
          ).catch((err) => {
            this.logger.error(
              `${this.logPrefix}ClickhouseWriter.flushAll`,
              err,
            );
          });
        },
      ),
    );
  }

  private trackActiveFlush(flush: Promise<void>): Promise<void> {
    this.activeFlushes.add(flush);
    flush.then(
      () => this.activeFlushes.delete(flush),
      () => this.activeFlushes.delete(flush),
    );
    return flush;
  }

  private isSizeError(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;

    const errorMessage = (error as Error).message?.toLowerCase() || "";

    return (
      // Check for ClickHouse size errors
      errorMessage.includes("size of json object") &&
      errorMessage.includes("extremely large") &&
      errorMessage.includes("expected not greater than")
    );
  }

  private isStringLengthError(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;

    const errorMessage = (error as Error).message?.toLowerCase() || "";

    // Node.js string size errors
    return errorMessage.includes("invalid string length");
  }

  /**
   * handleStringLength takes the queueItems and splits the queue in half.
   * It returns to lists, one items that are to be retried (first half), and a list that
   * should be re-added to the queue (second half).
   * That way, we should eventually avoid the JS string length error that happens due to the
   * concatenation.
   */
  private handleStringLengthError<T extends TableName>(
    tableName: T,
    queueItems: ClickhouseWriterQueueItem<PayloadMap[T]>[],
    truncate: (table: TableName, row: PayloadMap[T]) => PayloadMap[T],
    strategy: ClickhouseWriteStrategy<PayloadMap[TableName]>,
  ): {
    retryItems: ClickhouseWriterQueueItem<PayloadMap[T]>[];
    requeueItems: ClickhouseWriterQueueItem<PayloadMap[T]>[];
  } {
    // If batch size is 1, fallback to truncation to prevent infinite loops
    if (queueItems.length === 1) {
      const record = queueItems[0].data;
      const truncatedRecord = truncate(tableName, record);
      this.logger.warn(
        `${this.logPrefix}String length error with single record for ${tableName}, falling back to truncation`,
        {
          recordId: strategy.droppedId(record).id,
        },
      );
      return {
        retryItems: [
          {
            ...queueItems[0],
            data: truncatedRecord,
          },
        ],
        requeueItems: [],
      };
    }

    const splitPoint = Math.floor(queueItems.length / 2);
    const retryItems = queueItems.slice(0, splitPoint);
    const requeueItems = queueItems.slice(splitPoint);

    this.logger.info(
      `${this.logPrefix}Splitting batch for ${tableName} due to string length error. Retrying ${retryItems.length}, requeueing ${requeueItems.length}`,
    );

    return { retryItems, requeueItems };
  }

  private async flush<T extends TableName>(tableName: T, fullQueue = false) {
    const entityQueue = this.queue[tableName];
    if (entityQueue.length === 0) return;

    let queueItems = entityQueue.splice(
      0,
      fullQueue ? entityQueue.length : this.batchSize,
    );
    const writeStrategy = this.strategyFactory.create();
    const { prepare, truncate } = writeStrategy;

    // Log wait time
    queueItems.forEach((item) => {
      const waitTime = Date.now() - item.enqueuedAt;
      recordHistogram("langfuse.queue.clickhouse_writer.wait_time", waitTime, {
        format: this.strategyFactory.format,
        unit: "milliseconds",
      });
      recordDistribution(
        "langfuse.queue.clickhouse_writer.time_distribution",
        waitTime,
        {
          entity_type: tableName,
          type: "wait",
          attempt: item.requeued ? "retry" : "first",
          format: this.strategyFactory.format,
          unit: "milliseconds",
        },
      );
    });

    const currentSpan = getCurrentSpan();
    if (currentSpan) {
      currentSpan.setAttributes({
        [`${tableName}-length`]: queueItems.length,
      });
    }

    try {
      const processingStartTime = Date.now();

      let recordsToWrite = queueItems.map((item) => item.data);
      if (prepare) {
        recordsToWrite = recordsToWrite.map((record) =>
          prepare(tableName, record),
        );
      }
      let hasBeenTruncated = false;

      await backOff(
        async () =>
          this.writeToClickhouse({
            table: tableName,
            records: recordsToWrite,
            strategy: writeStrategy,
          }),
        {
          numOfAttempts: env.LANGFUSE_INGESTION_CLICKHOUSE_MAX_ATTEMPTS,
          retry: (error: Error, attemptNumber: number) => {
            const isRetryable = isRetryableClickhouseInsertError(error);
            const isSizeError = this.isSizeError(error);
            const isStringLengthError = this.isStringLengthError(error);

            if (isRetryable) {
              this.logger.warn(
                `${this.logPrefix}ClickHouse Writer failed with retryable error for ${tableName} (attempt ${attemptNumber}/${env.LANGFUSE_INGESTION_CLICKHOUSE_MAX_ATTEMPTS}): ${error.message}`,
                {
                  error: error.message,
                  attemptNumber,
                },
              );
              currentSpan?.addEvent("clickhouse-query-retry", {
                "retry.attempt": attemptNumber,
                "retry.error": error.message,
              });
              return true;
            } else if (isStringLengthError && truncate) {
              this.logger.warn(
                `${this.logPrefix}ClickHouse Writer failed with string length error for ${tableName} (attempt ${attemptNumber}/${env.LANGFUSE_INGESTION_CLICKHOUSE_MAX_ATTEMPTS}): Splitting batch and retrying`,
                {
                  error: error.message,
                  attemptNumber,
                  batchSize: queueItems.length,
                },
              );

              const { retryItems, requeueItems } = this.handleStringLengthError(
                tableName,
                queueItems,
                truncate,
                writeStrategy,
              );

              // Update records to write with only the retry items
              recordsToWrite = retryItems.map((item) => item.data);
              queueItems = retryItems;

              // Prepend requeue items to the front of the queue to maintain order as much as possible with parallel execution.
              if (requeueItems.length > 0) {
                const requeuedAt = Date.now();
                entityQueue.unshift(
                  ...requeueItems.map((item) => ({
                    ...item,
                    enqueuedAt: requeuedAt,
                    requeued: true,
                  })),
                );
              }

              currentSpan?.addEvent("clickhouse-query-split-retry", {
                "retry.attempt": attemptNumber,
                "retry.error": error.message,
                "split.retry_count": retryItems.length,
                "split.requeue_count": requeueItems.length,
              });
              return true;
            } else if (isSizeError && truncate && !hasBeenTruncated) {
              this.logger.warn(
                `${this.logPrefix}ClickHouse Writer failed with size error for ${tableName} (attempt ${attemptNumber}/${env.LANGFUSE_INGESTION_CLICKHOUSE_MAX_ATTEMPTS}): Truncating oversized records and retrying`,
                {
                  error: error.message,
                  attemptNumber,
                },
              );

              // Truncate oversized records
              recordsToWrite = recordsToWrite.map((record) =>
                truncate(tableName, record),
              );
              hasBeenTruncated = true;

              currentSpan?.addEvent("clickhouse-query-truncate-retry", {
                "retry.attempt": attemptNumber,
                "retry.error": error.message,
                truncated: true,
              });
              return true;
            }

            this.logger.error(
              `${this.logPrefix}ClickHouse query failed with non-retryable error: ${error.message}`,
              {
                error: error.message,
              },
            );
            return false;
          },
          startingDelay: 100,
          timeMultiple: 1,
          maxDelay: 100,
        },
      );

      // Log processing time
      const processingTime = Date.now() - processingStartTime;

      recordHistogram(
        "langfuse.queue.clickhouse_writer.processing_time",
        processingTime,
        {
          format: this.strategyFactory.format,
          unit: "milliseconds",
        },
      );
      recordDistribution(
        "langfuse.queue.clickhouse_writer.time_distribution",
        processingTime,
        {
          entity_type: tableName,
          type: "processing",
          format: this.strategyFactory.format,
          unit: "milliseconds",
        },
      );

      this.logger.debug(
        `${this.logPrefix}Flushed ${queueItems.length} records to Clickhouse ${tableName}. New queue length: ${entityQueue.length}`,
      );

      recordGauge(
        "ingestion_clickhouse_insert_queue_length",
        entityQueue.length,
        {
          format: this.strategyFactory.format,
          unit: "records",
          entityType: tableName,
        },
      );
    } catch (err) {
      this.logger.error(
        `${this.logPrefix}ClickhouseWriter.flush ${tableName}`,
        err,
      );

      this.logRejectedRow(tableName, err, queueItems, writeStrategy);

      // Re-add the records to the queue with incremented attempts
      const reason = classifyJobFailure(err);
      let droppedCount = 0;
      queueItems.forEach((item) => {
        if (item.attempts < this.maxAttempts) {
          entityQueue.push({
            ...item,
            attempts: item.attempts + 1,
            enqueuedAt: Date.now(),
            requeued: true,
          });
        } else {
          // TODO - Add to a dead letter queue in Redis rather than dropping
          recordIncrement("langfuse.queue.clickhouse_writer.error", 1, {
            format: this.strategyFactory.format,
            reason,
          });
          droppedCount++;
        }
      });

      if (droppedCount > 0) {
        recordIncrement(
          "langfuse.queue.clickhouse_writer.rows_dropped",
          droppedCount,
          {
            entity_type: tableName,
            format: this.strategyFactory.format,
            reason,
          },
        );

        const droppedIds = queueItems
          .filter((item) => item.attempts >= this.maxAttempts)
          .map((item) => writeStrategy.droppedId(item.data));

        this.logger.error(
          `${this.logPrefix}ClickhouseWriter: Max attempts reached, dropped ${droppedCount} ${tableName} record(s)`,
          { droppedIds },
        );
      }
    }
  }

  /** Log the row a ClickHouse parse error names, so its S3 event file can be found. */
  private logRejectedRow<T extends TableName>(
    tableName: T,
    err: unknown,
    queueItems: ClickhouseWriterQueueItem<PayloadMap[T]>[],
    strategy: ClickhouseWriteStrategy<PayloadMap[TableName]>,
  ) {
    const row = queueItems[failedRowNumber(err) - 1]?.data;
    if (!row) return;
    this.logger.error(
      `${this.logPrefix}ClickhouseWriter: ClickHouse rejected ${tableName} row`,
      {
        ...strategy.droppedId(row),
        blobStorageFilePath:
          "blob_storage_file_path" in row
            ? row.blob_storage_file_path
            : undefined,
      },
    );
  }

  public addToQueue<T extends TableName>(tableName: T, data: PayloadMap[T]) {
    if (this.allowedTable && tableName !== this.allowedTable) {
      throw new Error(
        `Native ClickHouse writer only accepts ${this.allowedTable}, got ${tableName}`,
      );
    }

    const entityQueue = this.queue[tableName];
    entityQueue.push({
      enqueuedAt: Date.now(),
      requeued: false,
      attempts: 1,
      data,
    });

    if (entityQueue.length >= this.batchSize) {
      this.logger.debug(
        `${this.logPrefix}Queue is full. Flushing ${tableName}...`,
      );

      this.trackActiveFlush(this.flush(tableName)).catch((err) => {
        this.logger.error(
          `${this.logPrefix}ClickhouseWriter.addToQueue flush`,
          err,
        );
      });
    }
  }

  /**
   * Insert rows right away and resolve once ClickHouse has acknowledged them.
   * Unlike `addToQueue`, rows are never buffered, requeued, or dropped: after
   * the same transient retries and oversize truncation as a flush, a failure
   * rejects, so the caller can hold its progress until the rows are durable.
   */
  public async insertNow<T extends TableName>(
    this: ClickhouseWriter<JsonWriterPayloadMap>,
    tableName: T,
    records: RecordInsertType<T>[],
  ): Promise<void> {
    if (records.length === 0) return;

    let recordsToWrite = records.map((record) =>
      clampDecimal64Fields(tableName, record),
    );
    let hasBeenTruncated = false;

    await backOff(
      () =>
        insertJsonRowsStreamed(this.client ?? clickhouseClient(), {
          table: tableName,
          records: recordsToWrite,
          clickhouse_settings: {
            log_comment: buildClickHouseLogComment({
              surface: "worker",
              route: "clickhouse-writer",
              projectId: MULTI_PROJECT_LOG_COMMENT_PROJECT_ID,
            }),
          },
        }),
      {
        numOfAttempts: this.maxAttempts,
        retry: (error: Error, attemptNumber: number) => {
          if (isRetryableClickhouseInsertError(error)) {
            this.logger.warn(
              `ClickhouseWriter.insertNow retrying ${tableName} after transient error (attempt ${attemptNumber}/${this.maxAttempts}): ${error.message}`,
            );
            return true;
          }
          if (this.isSizeError(error) && !hasBeenTruncated) {
            this.logger.warn(
              `ClickhouseWriter.insertNow truncating oversized ${tableName} records and retrying: ${error.message}`,
            );
            recordsToWrite = recordsToWrite.map((record) =>
              truncateOversizedRecord(tableName, record),
            );
            hasBeenTruncated = true;
            return true;
          }
          return false;
        },
        startingDelay: 100,
        timeMultiple: 1,
        maxDelay: 100,
      },
    );

    recordGauge("ingestion_clickhouse_insert", recordsToWrite.length, {
      format: this.strategyFactory.format,
    });
  }

  private async writeToClickhouse<T extends TableName>(params: {
    table: T;
    records: PayloadMap[T][];
    strategy: ClickhouseWriteStrategy<PayloadMap[TableName]>;
  }): Promise<void> {
    const startTime = Date.now();

    await params.strategy
      .write(this.client ?? clickhouseClient(), {
        table: params.table,
        records: params.records,
        clickhouse_settings: {
          log_comment: buildClickHouseLogComment({
            surface: "worker",
            route: "clickhouse-writer",
            projectId: MULTI_PROJECT_LOG_COMMENT_PROJECT_ID,
          }),
        },
      })
      .catch((err) => {
        this.logger.error(
          `${this.logPrefix}ClickhouseWriter.writeToClickhouse ${err}`,
        );
        throw err;
      });

    this.logger.debug(
      `${this.logPrefix}ClickhouseWriter.writeToClickhouse: ${Date.now() - startTime} ms`,
    );
    recordGauge("ingestion_clickhouse_insert", params.records.length, {
      format: this.strategyFactory.format,
    });
  }
}

/** 1-based row from ClickHouse parse errors, e.g. "Cannot parse input: ... (at row 11)"; NaN if absent. */
function failedRowNumber(err: unknown): number {
  const message = err instanceof Error ? err.message : "";
  return Number(/\(at row (\d+)\)/.exec(message)?.[1]);
}

type WriterPayloadMap = { [T in TableName]: object };

type JsonWriterPayloadMap = {
  [T in TableName]: RecordInsertType<T>;
};

type NativeWriterPayloadMap = {
  [T in TableName]: T extends TableName.EventsFull ? PreparedEvent : never;
};

type NativeTestWriterPayloadMap = {
  [T in TableName]: T extends TableName.EventsNativeTest
    ? PreparedEvent
    : never;
};

type ClickhouseQueue<PayloadMap extends WriterPayloadMap> = {
  [T in TableName]: ClickhouseWriterQueueItem<PayloadMap[T]>[];
};

type ClickhouseWriterQueueItem<Payload> = {
  /** When the item last entered the in-memory queue, including requeues. */
  enqueuedAt: number;
  requeued: boolean;
  attempts: number;
  data: Payload;
};
