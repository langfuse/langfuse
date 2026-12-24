import { type Readable } from "stream";
import { env } from "../../env";
import { activeClickhouseRlsSettings } from "../rls/clickhouseRls";
import {
  clickhouseClient,
  convertDateToClickhouseDateTime,
  PreferredClickhouseService,
  EXCEPTION_TAG_HEADER_NAME,
  resolveClickhouseService,
} from "../clickhouse/client";
import {
  ClickhouseExecExceptionTagTransform,
  trackExceptionTrailer,
} from "./clickhouseExecExceptionTag";
import { logger } from "../logger";
import { getTracer, instrumentAsync } from "../instrumentation";
import { randomUUID } from "crypto";
import { getClickhouseEntityType } from "../clickhouse/schemaUtils";
import { getLightweightDeleteModeOverride } from "../clickhouse/lightweightDelete";
import { NodeClickHouseClientConfigOptions } from "@clickhouse/client/dist/config";
import { type Span, context, SpanKind, trace } from "@opentelemetry/api";
import { backOff } from "exponential-backoff";
import { StorageService } from "../services/StorageService";
import { createEventUploadStorageService } from "../s3";
import { buildEventBucketPrefix } from "../ingestion/eventBucketPath";
import {
  ClickHouseSettings,
  type ProgressRow,
  type RowOrProgress,
  type DataFormat,
  isException,
  isProgressRow,
  isRow,
} from "@clickhouse/client";
import {
  RESOURCE_LIMIT_ERROR_MESSAGE,
  RESULT_SIZE_LIMIT_ERROR_MESSAGE,
} from "../../errors/errorMessages";
import {
  buildClickHouseLogComment,
  normalizeClickHouseQueryTags,
  type ClickHouseQueryTags,
  type NormalizedClickHouseQueryTags,
} from "../clickhouse/queryTags";
import {
  CLICKHOUSE_NETWORK_ERROR_PATTERNS,
  CLICKHOUSE_RESOURCE_ERROR_OUTCOMES,
  type ClickHouseQueryOutcome,
  clickHouseQueryErrorCode,
  clickHouseQueryFailureOutcome,
  clickHouseQueryShape,
  clickHouseQueryTableLabel,
  recordClickHouseQueryOutcome,
  recordClickHouseQueryElapsed,
} from "../clickhouse/queryOutcome";

/**
 * Re-exported so callers can build `Array(Tuple(...))` query parameters without
 * importing `@clickhouse/client` directly (e.g. composite `(col_a, col_b) IN`
 * predicates). A plain JS array serializes as an `Array`; `TupleParam` is what
 * renders each element as a `(...)` tuple, with string contents escaped.
 */
export { TupleParam } from "@clickhouse/client";

/**
 * Custom error class for ClickHouse resource-related errors
 */
// Error type configuration map
const ERROR_TYPE_CONFIG: Record<
  "MEMORY_LIMIT" | "OVERCOMMIT" | "TIMEOUT" | "RESULT_SIZE",
  {
    discriminators: string[];
  }
> = {
  RESULT_SIZE: {
    discriminators: ["too_many_rows_or_bytes", "limit for result exceeded"],
  },
  // Order matters: matched top-to-bottom, first hit wins. OvercommitTracker
  // kills also carry a "Memory limit … exceeded" phrase, so OVERCOMMIT must
  // precede MEMORY_LIMIT to keep the more specific cause in the outcome metric.
  OVERCOMMIT: {
    discriminators: ["overcommittracker"],
  },
  MEMORY_LIMIT: {
    discriminators: [
      "memory limit exceeded",
      "memory limit (for query) exceeded",
      "memory limit (total) exceeded",
      "memory limit (for user) exceeded",
      "memory limit",
    ],
  },
  TIMEOUT: {
    discriminators: ["timeout", "timed out"],
  },
};

type ErrorType = keyof typeof ERROR_TYPE_CONFIG;

export class ClickHouseResourceError extends Error {
  static ERROR_ADVICE_MESSAGE = RESOURCE_LIMIT_ERROR_MESSAGE;

  public readonly errorType: ErrorType;
  public readonly tags?: NormalizedClickHouseQueryTags;

  get adviceMessage(): string {
    return this.errorType === "RESULT_SIZE"
      ? RESULT_SIZE_LIMIT_ERROR_MESSAGE
      : ClickHouseResourceError.ERROR_ADVICE_MESSAGE;
  }

  constructor(
    errType: ErrorType,
    originalError: Error,
    tags?: NormalizedClickHouseQueryTags,
  ) {
    super(originalError.message, { cause: originalError });
    this.name = "ClickHouseResourceError";
    this.errorType = errType;
    this.tags = tags;
    // Preserve the original stack trace if available
    if (originalError.stack) {
      this.stack = originalError.stack;
    }
  }

  static is(error: unknown): error is ClickHouseResourceError {
    return (
      error instanceof ClickHouseResourceError ||
      (error instanceof Error && error.name === "ClickHouseResourceError")
    );
  }

  static wrapIfResourceError(
    originalError: Error,
    tags?: NormalizedClickHouseQueryTags,
  ): Error {
    const errorMessage = (originalError.message || "").toLowerCase();

    for (const [type, config] of Object.entries(ERROR_TYPE_CONFIG) as Array<
      [
        keyof typeof ERROR_TYPE_CONFIG,
        (typeof ERROR_TYPE_CONFIG)[keyof typeof ERROR_TYPE_CONFIG],
      ]
    >) {
      const hasDiscriminator = config.discriminators.some((discriminator) =>
        errorMessage.includes(discriminator.toLowerCase()),
      );

      if (hasDiscriminator) {
        return new ClickHouseResourceError(type, originalError, tags);
      }
    }

    return originalError;
  }
}

/**
 * Bounds an interactive read whose cost grows with the matching events:
 * threads, time, rows read, memory, and set, GROUP BY and sort sizes. Every
 * limit throws, so a read never returns a partial result.
 */
export const BOUNDED_READ_CLICKHOUSE_SETTINGS: ClickHouseSettings = {
  max_threads: 2,
  max_execution_time: 30,
  timeout_overflow_mode: "throw",
  max_rows_to_read: String(100_000_000),
  read_overflow_mode: "throw",
  max_memory_usage: String(512 * 1024 ** 2),
  max_bytes_in_set: String(128 * 1024 ** 2),
  set_overflow_mode: "throw",
  max_rows_to_group_by: String(1_000_000),
  group_by_overflow_mode: "throw",
  max_rows_to_sort: String(1_000_000),
  sort_overflow_mode: "throw",
};

/** `queryClickhouseAst` options for a read under `BOUNDED_READ_CLICKHOUSE_SETTINGS` on the read-only events service. */
export function boundedReadOptions(projectId: string, route: string) {
  return {
    projectId,
    preferredClickhouseService: "EventsReadOnly" as const,
    tags: { route },
    clickhouseSettings: BOUNDED_READ_CLICKHOUSE_SETTINGS,
    clickhouseConfigs: { request_timeout: 45_000 },
  };
}

/**
 * Whether a read stopped at a ClickHouse limit: ClickHouse's own row, byte or
 * set size error, or a `ClickHouseResourceError`.
 */
export function isClickHouseReadLimitError(error: unknown) {
  return (
    (error instanceof Error &&
      "type" in error &&
      [
        "TOO_MANY_ROWS",
        "TOO_MANY_BYTES",
        "TOO_MANY_ROWS_OR_BYTES",
        "SET_SIZE_LIMIT_EXCEEDED",
      ].includes(String(error.type))) ||
    ClickHouseResourceError.is(error)
  );
}

let s3StorageServiceClient: StorageService;

const getS3StorageServiceClient = (bucketName: string): StorageService => {
  if (!s3StorageServiceClient) {
    s3StorageServiceClient = createEventUploadStorageService(bucketName);
  }
  return s3StorageServiceClient;
};

/**
 * Guard against reads from the legacy 'events' table.
 * Reads must use events_core or events_full instead.
 * Matches "FROM events" or "JOIN events" as a standalone table name
 * (not events_core, events_full, or CTE aliases like filtered_events).
 */
const LEGACY_EVENTS_TABLE_PATTERN = /\b(?:from|join)\s+events\b(?!_)/i;

function assertNoLegacyEventsRead(query: string): void {
  if (LEGACY_EVENTS_TABLE_PATTERN.test(query)) {
    throw new Error(
      `Reading from legacy 'events' table is forbidden. Use events_core or events_full. Query: ${query.slice(0, 200)}`,
    );
  }
}

export async function upsertClickhouse<
  T extends Record<string, unknown>,
>(opts: {
  table: "scores" | "traces" | "observations" | "traces_null";
  records: T[];
  eventBodyMapper: (body: T) => Record<string, unknown>;
  tags?: ClickHouseQueryTags;
}): Promise<void> {
  return await instrumentAsync(
    { name: "clickhouse-upsert", spanKind: SpanKind.CLIENT },
    async (span) => {
      // https://opentelemetry.io/docs/specs/semconv/database/database-spans/
      span.setAttribute("ch.query.table", opts.table);
      span.setAttribute("db.system", "clickhouse");
      span.setAttribute("db.operation.name", "UPSERT");

      await Promise.all(
        opts.records.map(async (record) => {
          // drop trailing s and pretend it's always a create.
          // Only applicable to scores and traces.
          let eventType = `${opts.table.slice(0, -1)}-create`;
          if (opts.table === "observations") {
            // @ts-ignore - If it's an observation we now that `type` is a string
            eventType = `${record["type"].toLowerCase()}-create`;
          }

          const eventId = randomUUID();
          const entityType = getClickhouseEntityType(eventType);
          const bucketPath = `${buildEventBucketPrefix({
            projectId: String(record.project_id),
            entityType,
            entityId: String(record.id),
          })}${eventId}.json`;

          if (env.LANGFUSE_ENABLE_BLOB_STORAGE_FILE_LOG === "true") {
            // Write new file directly to ClickHouse. We don't use the ClickHouse writer here as we expect more limited traffic
            // and are not worried that much about latency.
            await clickhouseClient().insert({
              table: "blob_storage_file_log",
              values: [
                {
                  id: randomUUID(),
                  project_id: record.project_id,
                  entity_type: entityType,
                  entity_id: record.id,
                  event_id: eventId,
                  bucket_name: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
                  bucket_path: bucketPath,
                  event_ts: convertDateToClickhouseDateTime(new Date()),
                  is_deleted: 0,
                },
              ],
              format: "JSONEachRow",
              clickhouse_settings: {
                log_comment: buildClickHouseLogComment(opts.tags),
              },
            });
          }

          return getS3StorageServiceClient(
            env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
          ).uploadJson(bucketPath, [
            {
              id: eventId,
              timestamp: new Date().toISOString(),
              type: eventType,
              body: opts.eventBodyMapper(record),
            },
          ]);
        }),
      );

      const res = await clickhouseClient().insert({
        table: opts.table,
        values: opts.records.map((record) => ({
          ...record,
          event_ts: convertDateToClickhouseDateTime(new Date()),
        })),
        format: "JSONEachRow",
        clickhouse_settings: {
          log_comment: buildClickHouseLogComment(opts.tags),
        },
      });
      // same logic as for prisma. we want to see queries in development
      if (env.NODE_ENV === "development") {
        logger.info(`clickhouse:insert ${res.query_id} ${opts.table}`);
      }

      span.setAttribute("ch.queryId", res.query_id);

      // add summary headers to the span. Helps to tune performance
      recordSummaryOnSpan(span, res.response_headers);
    },
  );
}

export async function* queryClickhouseStream<T>(
  opts: ClickhouseQueryOpts & { queryId?: string },
): AsyncGenerator<T> {
  if (!opts.allowLegacyEventsRead) assertNoLegacyEventsRead(opts.query);
  const normalizedTags = normalizeClickHouseQueryTags(opts.tags);
  const tracer = getTracer("clickhouse-query-stream");
  const span = tracer.startSpan("clickhouse-query-stream", {
    kind: SpanKind.CLIENT,
  });

  // Client-generated so failures before/without a response still carry a
  // query_id on errors and spans; system.query_log stays pollable by id.
  const queryId = opts.queryId ?? randomUUID();

  try {
    setSpanQueryAttributes(span, opts.query);
    span.setAttribute("ch.queryId", queryId);

    const res = await context
      .with(trace.setSpan(context.active(), span), () =>
        sendClickhouseQuery({ ...opts, format: "JSONEachRow", span, queryId }),
      )
      .catch((error) => {
        throw ClickHouseResourceError.wrapIfResourceError(
          error as Error,
          normalizedTags,
        );
      });

    for await (const rows of res.stream<T>()) {
      for (const row of rows) {
        yield handleExceptionRow(row.json());
      }
    }
  } catch (error) {
    if (error instanceof ClickHouseResourceError) {
      const enriched = enrichWithQueryId(error, queryId);
      throw enriched === error
        ? error
        : new ClickHouseResourceError(
            error.errorType,
            enriched,
            normalizedTags,
          );
    }
    throw ClickHouseResourceError.wrapIfResourceError(
      enrichWithQueryId(error as Error, queryId),
      normalizedTags,
    );
  } finally {
    span.end();
  }
}

/**
 * Raw passthrough read for the blob-export path (LFE-10402): yields each row's
 * unparsed JSONEachRow text (no trailing newline) instead of its parsed object.
 * Skips the per-row `JSON.parse` (`row.json()`) and lets the caller skip the
 * re-serialize step — the dominant CPU cost on large exports — while reusing the
 * exact same client machinery as {@link queryClickhouseStream}, including its
 * built-in mid-stream exception detection. A failed query therefore throws here,
 * just like the parsed path, so the pipeline aborts instead of emitting a
 * truncated object — no out-of-band system.query_log check needed.
 *
 * IMPORTANT: that mid-stream detection only works on ClickHouse >= 25.11 (it
 * relies on the `x-clickhouse-exception-tag` response header). On older servers
 * a query that fails after a 200 response is NOT detected and this can silently
 * yield a truncated object. The only caller (blob raw-passthrough export) is an
 * experimental, per-project opt-in gated on that version — see
 * RAW_PASSTHROUGH_MIN_CLICKHOUSE_VERSION in features/analytics-integrations.
 */
export async function* queryClickhouseStreamRawText(
  opts: ClickhouseQueryOpts,
): AsyncGenerator<string> {
  if (!opts.allowLegacyEventsRead) assertNoLegacyEventsRead(opts.query);
  const normalizedTags = normalizeClickHouseQueryTags(opts.tags);
  const tracer = getTracer("clickhouse-query-stream-raw-text");
  const span = tracer.startSpan("clickhouse-query-stream-raw-text", {
    kind: SpanKind.CLIENT,
  });

  // Client-generated so failures before/without a response still carry a
  // query_id on errors and spans; system.query_log stays pollable by id.
  const queryId = randomUUID();

  try {
    setSpanQueryAttributes(span, opts.query);
    span.setAttribute("ch.queryId", queryId);

    const res = await context
      .with(trace.setSpan(context.active(), span), () =>
        sendClickhouseQuery({ ...opts, format: "JSONEachRow", span, queryId }),
      )
      .catch((error) => {
        throw ClickHouseResourceError.wrapIfResourceError(
          error as Error,
          normalizedTags,
        );
      });

    for await (const rows of res.stream()) {
      for (const row of rows) {
        yield row.text;
      }
    }
  } catch (error) {
    if (error instanceof ClickHouseResourceError) {
      const enriched = enrichWithQueryId(error, queryId);
      throw enriched === error
        ? error
        : new ClickHouseResourceError(
            error.errorType,
            enriched,
            normalizedTags,
          );
    }
    throw ClickHouseResourceError.wrapIfResourceError(
      enrichWithQueryId(error as Error, queryId),
      normalizedTags,
    );
  } finally {
    span.end();
  }
}

// Blob-export Parquet settings (LFE-10463). CH buffers a row group in memory and
// flushes at whichever cap hits first. The bytes cap is the real memory governor
// (auto-adapts to row width); set below CH's 512 MiB default since the dispatcher
// exports up to 4 tables concurrently (peak ≈ 4×). The row cap bounds narrow tables.
//
// The remaining settings guard Arrow's 2^31-byte ceiling on a single column-chunk
// buffer ("Capacity error: array cannot contain more than 2147483646 bytes",
// surfacing to the worker as ECONNRESET mid-stream). Two ClickHouse behaviors
// compose into it: ParquetBlockOutputFormat splits oversized staging by rows
// only, so the bytes cap above cannot split one fat pipeline chunk (sorted/FINAL
// stages emit blocks bounded by max_block_size rows, not bytes), and the
// writer's page/dictionary size checks run once per write batch, so multi-MB
// payload values overshoot int32 limits between checks (~125 × 17 MiB values in
// one 1024-value batch overflow the dictionary before its 1 MiB fallback fires).
export const BLOB_EXPORT_PARQUET_CLICKHOUSE_SETTINGS: ClickHouseSettings = {
  output_format_parquet_row_group_size: "1000000",
  output_format_parquet_row_group_size_bytes: String(128 * 1024 * 1024), // 128 MiB
  // Keep source chunks small so the bytes cap actually binds; at the default
  // ~65k rows per sorted block, multi-MB payloads reach multi-GiB row groups.
  max_block_size: "8192",
  // Run the size checks every 16 rows instead of 1024, capping the per-page /
  // per-dictionary overshoot at 16 rows' worth of bytes.
  output_format_parquet_batch_size: "16",
  // 0 disables dictionary encoding. Near-unique LLM payloads fall back to plain
  // anyway (dictionary ≈ data), and disabling removes the Arrow dictionary
  // memo-table ceiling as a failure class; zstd output compression recovers
  // most of the size difference on low-cardinality columns.
  output_format_parquet_max_dictionary_size: "0",
};

export type ClickhouseExecRawResult = {
  queryId: string;
  // Raw response body, already wrapped by the exception-tag Transform so a
  // mid-stream failure (CH >= 25.11) errors it instead of truncating.
  stream: Readable;
  responseHeaders: Record<string, string | string[] | undefined>;
};

/**
 * Raw byte read for blob exports whose file ClickHouse formats. Runs the query
 * via `clickhouseClient().exec()` (returns the unparsed HTTP body as a
 * {@link Readable}) and appends `FORMAT <format>` to the SQL — exec has no
 * `format` param. Streams the formatted bytes (e.g. Parquet) straight to upload,
 * offloading encoding and compression to ClickHouse.
 *
 * `exec()` skips the ResultSet machinery and its mid-stream exception detection,
 * so we restore it by piping through {@link ClickhouseExecExceptionTagTransform}
 * — the stream errors on a failed query, aborting the upload before any commit.
 * Detection needs CH >= 25.11 (exception-tag header), the same caveat as raw
 * passthrough — see RAW_PASSTHROUGH_MIN_CLICKHOUSE_VERSION. Pass format
 * settings via `clickhouseSettings`.
 */
export async function queryClickhouseExecRaw(
  opts: ClickhouseQueryOpts & { format: string; abortSignal?: AbortSignal },
): Promise<ClickhouseExecRawResult> {
  if (!opts.allowLegacyEventsRead) assertNoLegacyEventsRead(opts.query);
  const normalizedTags = normalizeClickHouseQueryTags(opts.tags);
  const tracer = getTracer("clickhouse-query-exec-raw");
  const span = tracer.startSpan("clickhouse-query-exec-raw", {
    kind: SpanKind.CLIENT,
  });

  // Client-generated so failures before/without a response still carry a
  // query_id on errors and spans; system.query_log stays pollable by id.
  const queryId = randomUUID();

  try {
    const queryWithFormat = `${opts.query}\nFORMAT ${opts.format}`;
    setSpanQueryAttributes(span, queryWithFormat);
    span.setAttribute("ch.queryId", queryId);

    // Failures reject into the outer catch, which enriches with the query_id
    // and wraps resource errors exactly once.
    const res = await context.with(
      trace.setSpan(context.active(), span),
      async () => {
        const client = clickhouseClient(
          opts.clickhouseConfigs,
          opts.preferredClickhouseService,
        );
        // `exec()` resolves on response headers; compare with `ch.elapsed_ns`.
        const startedAt = performance.now();
        const res = await client.exec({
          query: queryWithFormat,
          query_params: opts.params,
          use_multipart_params_auto: opts.useMultipartParamsAuto,
          query_id: queryId,
          clickhouse_settings: {
            ...opts.clickhouseSettings,
            ...activeClickhouseRlsSettings(),
            log_comment: JSON.stringify(normalizedTags),
          },
          abort_signal: opts.abortSignal,
        });
        span.setAttribute(
          "ch.client.time_to_headers_ms",
          performance.now() - startedAt,
        );
        return res;
      },
    );
    for (const [key, value] of Object.entries(normalizedTags)) {
      span.setAttribute(`ch.tag.${key}`, value);
    }
    recordSummaryOnSpan(span, res.response_headers);

    if (env.NODE_ENV === "development") {
      logger.info(`clickhouse:exec ${res.query_id} ${queryWithFormat}`);
    }

    const exceptionTag = res.response_headers[EXCEPTION_TAG_HEADER_NAME] as
      | string
      | undefined;

    const wrapError = (error: Error) =>
      ClickHouseResourceError.wrapIfResourceError(
        enrichWithQueryId(error, queryId),
        normalizedTags,
      );
    const guardedStream = res.stream.pipe(
      new ClickhouseExecExceptionTagTransform({ exceptionTag, wrapError }),
    );
    const serverError = trackExceptionTrailer(res.stream, exceptionTag);

    // The span outlives this function (it covers the consumer's read). Forward
    // source errors (e.g. mid-transfer connection resets) so the consumer sees
    // them, enriched like the other error paths of this function. A connection
    // dropped after an exception trailer surfaces as the server's error.
    res.stream.on("error", (error) =>
      guardedStream.destroy(wrapError(serverError() ?? error)),
    );
    // `.pipe()` only wires src→dest, so destroying guardedStream (e.g. the
    // worker's pipeline aborting on an upload failure) would leave the live CH
    // body streaming into an unread socket — pinning a connection slot and query
    // thread until the request timeout. 'close' fires on every termination path
    // (end, error, no-arg destroy); span.end() is idempotent.
    guardedStream.once("close", () => {
      span.end();
      if (!res.stream.destroyed) res.stream.destroy();
    });

    return {
      queryId,
      stream: guardedStream,
      responseHeaders: res.response_headers,
    };
  } catch (error) {
    span.end();
    if (error instanceof ClickHouseResourceError) throw error;
    throw ClickHouseResourceError.wrapIfResourceError(
      enrichWithQueryId(error as Error, queryId),
      normalizedTags,
    );
  }
}

function enrichWithQueryId(error: Error, queryId: string | undefined): Error {
  if (!queryId) return error;
  const enriched = new Error(`${error.message} [query_id: ${queryId}]`, {
    cause: error,
  });
  enriched.stack = error.stack;
  return enriched;
}

/**
 * ClickHouse has a quirk when it comes to handling exceptions mid response.
 * It will simply output a row with "exception" key inside, which is indistinguishable from
 * a query like `SELECT "my lovely string" AS exception;` may return.
 *
 * E.g.:
 * ```
 * {"exception":"Code: 395. DB::Exception: memory limit exceeded: would use l0.23 GiB"}
 * ```
 *
 * This function makes the best effort to convert such rows into errors and throws them.
 *
 * See:
 * - https://github.com/ClickHouse/clickhouse-js/issues/332
 * - https://github.com/ClickHouse/ClickHouse/issues/75175
 *
 * Ideally this should get fixed in the future versions of ClickHouse.
 */
function handleExceptionRow<T>(parsedRow: T): T {
  if (
    typeof parsedRow === "object" &&
    parsedRow !== null &&
    Object.keys(parsedRow).length === 1 &&
    "exception" in parsedRow
  ) {
    const potentialException = (parsedRow as { exception: string }).exception;
    if (potentialException.match(/^Code: (\d+)/)) {
      logger.error(
        `[clickhouse] Exception row detected: ${potentialException}`,
        parsedRow,
      );
      throw new Error(potentialException);
    }
  }
  return parsedRow;
}

export type ClickhouseQueryOpts = {
  query: string;
  params?: Record<string, unknown>;
  useMultipartParamsAuto?: boolean;
  clickhouseConfigs?: NodeClickHouseClientConfigOptions;
  tags?: ClickHouseQueryTags;
  preferredClickhouseService?: PreferredClickhouseService;
  clickhouseSettings?: ClickHouseSettings;
  allowLegacyEventsRead?: boolean;
};

/**
 * ClickHouse writes this header when the response starts, so for a result
 * larger than its output buffer the values cover only the work done until then.
 */
function parseClickHouseSummary(
  responseHeaders: Record<string, string | string[] | undefined>,
): Record<string, string> | undefined {
  const summaryHeader = responseHeaders["x-clickhouse-summary"];
  if (!summaryHeader) return undefined;
  try {
    return Array.isArray(summaryHeader)
      ? JSON.parse(summaryHeader[0])
      : JSON.parse(summaryHeader);
  } catch (error) {
    logger.debug(
      `Failed to parse clickhouse summary header ${summaryHeader}`,
      error,
    );
    return undefined;
  }
}

/**
 * The number of result rows from the summary header, or null when it is
 * missing. Exact only for queries run with `wait_end_of_query`.
 */
export function getClickHouseResultRowCount(
  responseHeaders: Record<string, string | string[] | undefined>,
): number | null {
  const resultRows = Number(
    parseClickHouseSummary(responseHeaders)?.result_rows,
  );
  return Number.isSafeInteger(resultRows) ? resultRows : null;
}

export function recordSummaryOnSpan(
  span: Span,
  responseHeaders: Record<string, string | string[] | undefined>,
): void {
  const summary = parseClickHouseSummary(responseHeaders);
  if (!summary) return;
  for (const [key, value] of Object.entries(summary)) {
    span.setAttribute(`ch.${key}`, value);
  }
}

function setSpanQueryAttributes(span: Span, query: string): void {
  span.setAttribute("ch.query.text", query);
  span.setAttribute("ch.query.shape", clickHouseQueryShape(query));
  span.setAttribute("db.system", "clickhouse");
  span.setAttribute("db.query.text", query);
  span.setAttribute("db.operation.name", "SELECT");
}

async function sendClickhouseQuery<F extends DataFormat>(opts: {
  query: string;
  params?: Record<string, unknown>;
  useMultipartParamsAuto?: boolean;
  clickhouseConfigs?: NodeClickHouseClientConfigOptions;
  tags?: ClickHouseQueryTags;
  preferredClickhouseService?: PreferredClickhouseService;
  clickhouseSettings?: ClickHouseSettings;
  format: F;
  span: Span;
  queryId?: string;
  abortSignal?: AbortSignal;
}) {
  const normalizedTags = normalizeClickHouseQueryTags(opts.tags);
  const client = clickhouseClient(
    opts.clickhouseConfigs,
    opts.preferredClickhouseService,
  );
  // `query()` resolves on response headers; compare with `ch.elapsed_ns`.
  const startedAt = performance.now();
  const res = await client.query({
    query: opts.query,
    format: opts.format,
    query_params: opts.params,
    use_multipart_params_auto: opts.useMultipartParamsAuto,
    ...(opts.queryId ? { query_id: opts.queryId } : {}),
    ...(opts.abortSignal ? { abort_signal: opts.abortSignal } : {}),
    clickhouse_settings: {
      ...opts.clickhouseSettings,
      ...activeClickhouseRlsSettings(),
      log_comment: JSON.stringify(normalizedTags),
    },
  });
  opts.span.setAttribute(
    "ch.client.time_to_headers_ms",
    performance.now() - startedAt,
  );

  if (env.NODE_ENV === "development") {
    logger.info(`clickhouse:query ${res.query_id} ${opts.query}`);
  }

  opts.span.setAttribute("ch.queryId", res.query_id);
  for (const [key, value] of Object.entries(normalizedTags)) {
    opts.span.setAttribute(`ch.tag.${key}`, value);
  }
  recordSummaryOnSpan(opts.span, res.response_headers);

  return res;
}

/**
 * Determines if an error is retryable (socket hang up, connection reset, broken pipe, etc.)
 */
function isRetryableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const errorMessage = (error as Error).message?.toLowerCase() || "";

  // Check for socket hang up and other network-related errors
  return CLICKHOUSE_NETWORK_ERROR_PATTERNS.some((pattern) =>
    errorMessage.includes(pattern),
  );
}

/** `cause` is the abort signal's reason. */
export class ClickHouseQueryAbortedError extends Error {
  constructor(cause?: unknown) {
    super("ClickHouse query aborted", { cause });
    this.name = "ClickHouseQueryAbortedError";
  }

  /** Aborted by a deadline such as `AbortSignal.timeout()`, not by a client leaving. */
  get isClientTimeout(): boolean {
    return this.cause instanceof Error && this.cause.name === "TimeoutError";
  }
}

function isResourceError(error: unknown): boolean {
  return (
    error instanceof ClickHouseResourceError ||
    (error instanceof Error &&
      ClickHouseResourceError.wrapIfResourceError(error) instanceof
        ClickHouseResourceError)
  );
}

export async function queryClickhouse<T>(
  opts: ClickhouseQueryOpts,
): Promise<T[]> {
  if (!opts.allowLegacyEventsRead) assertNoLegacyEventsRead(opts.query);
  const normalizedTags = normalizeClickHouseQueryTags(opts.tags);
  const table = clickHouseQueryTableLabel(opts.query);
  const shape = clickHouseQueryShape(opts.query, table);
  const clickhouseService = resolveClickhouseService(
    opts.preferredClickhouseService,
  );
  return await instrumentAsync(
    { name: "clickhouse-query", spanKind: SpanKind.CLIENT },
    async (span) => {
      setSpanQueryAttributes(span, opts.query);

      let summary: Record<string, string> | undefined;
      const rows = await backOff(
        async () => {
          const res = await sendClickhouseQuery({
            ...opts,
            clickhouseSettings: {
              asterisk_include_alias_columns: 1,
              asterisk_include_materialized_columns: 1,
              ...opts.clickhouseSettings,
            },
            format: "JSONEachRow",
            span,
          });
          summary = parseClickHouseSummary(res.response_headers);
          return (await res.json<T>()).map(handleExceptionRow);
        },
        {
          numOfAttempts: env.LANGFUSE_CLICKHOUSE_QUERY_MAX_ATTEMPTS,
          retry: (error: Error, attemptNumber: number) => {
            const shouldRetry = isRetryableError(error);
            if (shouldRetry) {
              logger.warn(
                `ClickHouse query failed with retryable error (attempt ${attemptNumber}/${env.LANGFUSE_CLICKHOUSE_QUERY_MAX_ATTEMPTS}): ${error.message}`,
                {
                  error: error.message,
                  attemptNumber,
                  tags: normalizedTags,
                },
              );
              span.addEvent("clickhouse-query-retry", {
                "retry.attempt": attemptNumber,
                "retry.error": error.message,
              });
            } else {
              logger.error(
                `ClickHouse query failed with non-retryable error: ${error.message}`,
                {
                  error: error.message,
                  tags: normalizedTags,
                },
              );
            }
            return shouldRetry;
          },
          startingDelay: 100,
          timeMultiple: 1,
          maxDelay: 100,
        },
      ).catch((error) => {
        const wrapped = ClickHouseResourceError.wrapIfResourceError(
          error as Error,
          normalizedTags,
        );
        recordClickHouseQueryOutcome(
          wrapped instanceof ClickHouseResourceError
            ? CLICKHOUSE_RESOURCE_ERROR_OUTCOMES[wrapped.errorType]
            : clickHouseQueryFailureOutcome(error),
          normalizedTags,
          table,
          shape,
          clickhouseService,
          error,
        );
        throw wrapped;
      });

      recordClickHouseQueryOutcome(
        "success",
        normalizedTags,
        table,
        shape,
        clickhouseService,
      );
      if (summary) {
        recordClickHouseQueryElapsed(
          summary,
          normalizedTags,
          table,
          shape,
          clickhouseService,
        );
      }
      return rows;
    },
  );
}

type ClickHouseProgressQueryOpts = ClickhouseQueryOpts & {
  abortSignal?: AbortSignal;
  /**
   * `max_execution_time` is the caller's remaining time budget, so a ClickHouse
   * `TIMEOUT_EXCEEDED` is that budget running out and is recorded as
   * `deadline`. Other timeouts, such as a socket timeout, stay `timeout`.
   */
  callerDeadline?: boolean;
};

export async function* queryClickhouseWithProgress<T>(
  opts: ClickHouseProgressQueryOpts,
): AsyncGenerator<RowOrProgress<T>> {
  if (!opts.allowLegacyEventsRead) assertNoLegacyEventsRead(opts.query);
  const normalizedTags = normalizeClickHouseQueryTags(opts.tags);
  const table = clickHouseQueryTableLabel(opts.query);
  const shape = clickHouseQueryShape(opts.query, table);
  const clickhouseService = resolveClickhouseService(
    opts.preferredClickhouseService,
  );
  const progressContext = {
    normalizedTags,
    table,
    shape,
    clickhouseService,
    callerDeadline: opts.callerDeadline ?? false,
  };

  const tracer = getTracer("clickhouse-query-progress");
  const span = tracer.startSpan("clickhouse-query-progress", {
    kind: SpanKind.CLIENT,
  });

  try {
    setSpanQueryAttributes(span, opts.query);
    yield* runClickHouseProgressAttempts<T>(opts, span, progressContext);
  } finally {
    span.end();
  }
}

async function* runClickHouseProgressAttempts<T>(
  opts: ClickHouseProgressQueryOpts,
  span: Span,
  progressContext: ClickHouseProgressQueryContext,
): AsyncGenerator<RowOrProgress<T>> {
  let emittedDataRow = false;
  let completed = { read_rows: 0, read_bytes: 0, elapsed_ns: 0 };
  let outcomeRecorded = false;
  const recordError = (error: unknown, queryId?: string) => {
    outcomeRecorded = true;
    return recordClickHouseProgressError(error, queryId, progressContext);
  };
  const maxAttempts = Math.max(1, env.LANGFUSE_CLICKHOUSE_QUERY_MAX_ATTEMPTS);

  try {
    for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber++) {
      // Client-generated so failures before/without a response still carry a
      // query_id on errors and spans; system.query_log stays pollable by id.
      const queryId = randomUUID();
      const progress = createClickHouseProgressAccumulator(completed);
      try {
        const { response, summary } = await startClickHouseProgressAttempt(
          opts,
          span,
          progressContext.normalizedTags,
          queryId,
        );
        for await (const event of streamClickHouseProgressResponse<T>(
          response,
        )) {
          opts.abortSignal?.throwIfAborted();
          if (isException(event))
            recordError(new Error(event.exception), queryId);
          if (isRow(event)) emittedDataRow = true;
          yield isProgressRow(event) ? progress.add(event) : event;
        }
        opts.abortSignal?.throwIfAborted();
        if (!outcomeRecorded) {
          outcomeRecorded = true;
          recordClickHouseProgressSuccess(summary, progressContext);
        }
        return;
      } catch (error) {
        if (opts.abortSignal?.aborted) {
          const aborted = new ClickHouseQueryAbortedError(
            opts.abortSignal.reason,
          );
          // A deadline reason reads like a CH timeout, so only a different error is checked.
          const resourceError =
            error !== opts.abortSignal.reason && isResourceError(error);
          if (!outcomeRecorded)
            recordError(resourceError ? error : aborted, queryId);
          throw aborted;
        }
        if (outcomeRecorded) throw error;
        if (
          shouldRetryClickHouseProgress(
            error,
            emittedDataRow,
            attemptNumber,
            maxAttempts,
          )
        ) {
          completed = progress.totals;
          await retryClickHouseProgress(
            error,
            attemptNumber,
            maxAttempts,
            progressContext.normalizedTags,
            span,
          );
          continue;
        }
        throw recordError(error, queryId);
      }
    }
  } finally {
    /**
     * Consumer return()/break, or a throw in its loop body, closes the stream
     * without reaching EOF or catch. A consumer that stops on purpose aborts
     * its signal first; without an abort this path counts as an error.
     */
    if (!outcomeRecorded)
      recordError(
        opts.abortSignal?.aborted
          ? new ClickHouseQueryAbortedError(opts.abortSignal.reason)
          : new Error(
              "ClickHouse stream closed by its consumer without an abort",
            ),
      );
  }
}

async function startClickHouseProgressAttempt(
  opts: ClickhouseQueryOpts & { abortSignal?: AbortSignal },
  span: Span,
  normalizedTags: NormalizedClickHouseQueryTags,
  queryId: string,
): Promise<{
  response: ClickHouseProgressResponse;
  summary: Record<string, string> | undefined;
}> {
  opts.abortSignal?.throwIfAborted();
  span.setAttribute("ch.queryId", queryId);
  const response = await context
    .with(trace.setSpan(context.active(), span), () =>
      sendClickhouseQuery({
        ...opts,
        clickhouseSettings: {
          asterisk_include_alias_columns: 1,
          asterisk_include_materialized_columns: 1,
          ...opts.clickhouseSettings,
        },
        format: "JSONEachRowWithProgress",
        span,
        queryId,
      }),
    )
    .catch((error) => {
      throw ClickHouseResourceError.wrapIfResourceError(
        error as Error,
        normalizedTags,
      );
    });

  return {
    response,
    summary: parseClickHouseSummary(response.response_headers),
  };
}

async function* streamClickHouseProgressResponse<T>(
  response: ClickHouseProgressResponse,
): AsyncGenerator<RowOrProgress<T>> {
  for await (const rows of response.stream()) {
    for (const row of rows) yield row.json() as RowOrProgress<T>;
  }
}

/** Own cumulative maxima; completed work is counted once across retries. */
function createClickHouseProgressAccumulator(
  completed: ClickHouseProgressCounters,
) {
  const totals = { ...completed };
  return {
    totals,
    add: ({ progress }: ProgressRow): ProgressRow => {
      const result = { ...progress };
      for (const key of ["read_rows", "read_bytes", "elapsed_ns"] as const) {
        const value = Number(progress[key]);
        if (Number.isFinite(value)) {
          totals[key] = Math.max(totals[key], completed[key] + value);
        }
        result[key] = String(totals[key]);
      }
      const estimate = Number(progress.total_rows_to_read);
      if (estimate > 0) {
        result.total_rows_to_read = String(
          Math.max(
            totals.read_rows,
            completed.read_rows + (Number.isFinite(estimate) ? estimate : 0),
          ),
        );
      }
      return { progress: result };
    },
  };
}

function recordClickHouseProgressSuccess(
  summary: Record<string, string> | undefined,
  context: ClickHouseProgressQueryContext,
): void {
  recordClickHouseQueryOutcome(
    "success",
    context.normalizedTags,
    context.table,
    context.shape,
    context.clickhouseService,
  );
  if (summary) {
    recordClickHouseQueryElapsed(
      summary,
      context.normalizedTags,
      context.table,
      context.shape,
      context.clickhouseService,
    );
  }
}

function shouldRetryClickHouseProgress(
  error: unknown,
  emittedDataRow: boolean,
  attemptNumber: number,
  maxAttempts: number,
): boolean {
  return (
    !emittedDataRow &&
    attemptNumber < maxAttempts &&
    !(error instanceof ClickHouseQueryAbortedError) &&
    isRetryableError(error)
  );
}

async function retryClickHouseProgress(
  error: unknown,
  attemptNumber: number,
  maxAttempts: number,
  normalizedTags: NormalizedClickHouseQueryTags,
  span: Span,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  logger.warn(
    `ClickHouse query failed with retryable error (attempt ${attemptNumber}/${maxAttempts}): ${message}`,
    {
      error: message,
      attemptNumber,
      tags: normalizedTags,
    },
  );
  span.addEvent("clickhouse-query-retry", {
    "retry.attempt": attemptNumber,
    "retry.error": message,
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
}

function clickHouseProgressFailureOutcome(
  error: unknown,
  wrapped: Error,
  callerDeadline: boolean,
): ClickHouseQueryOutcome {
  if (error instanceof ClickHouseQueryAbortedError) {
    return error.isClientTimeout ? "deadline" : "client_closed";
  }
  if (!(wrapped instanceof ClickHouseResourceError))
    return clickHouseQueryFailureOutcome(error);
  if (
    callerDeadline &&
    clickHouseQueryErrorCode(error) === "timeout_exceeded"
  ) {
    return "deadline";
  }
  return CLICKHOUSE_RESOURCE_ERROR_OUTCOMES[wrapped.errorType];
}

function recordClickHouseProgressError(
  error: unknown,
  queryId: string | undefined,
  context: ClickHouseProgressQueryContext,
): Error {
  const originalError = error as Error;
  const wrapped =
    originalError instanceof ClickHouseResourceError
      ? new ClickHouseResourceError(
          originalError.errorType,
          enrichWithQueryId(originalError, queryId),
          context.normalizedTags,
        )
      : ClickHouseResourceError.wrapIfResourceError(
          enrichWithQueryId(originalError, queryId),
          context.normalizedTags,
        );
  recordClickHouseQueryOutcome(
    clickHouseProgressFailureOutcome(error, wrapped, context.callerDeadline),
    context.normalizedTags,
    context.table,
    context.shape,
    context.clickhouseService,
    error,
  );
  return wrapped;
}

type ClickHouseProgressCounters = {
  read_rows: number;
  read_bytes: number;
  elapsed_ns: number;
};

type ClickHouseProgressResponse = {
  stream: () => AsyncIterable<ReadonlyArray<{ json: () => unknown }>>;
};

type ClickHouseProgressQueryContext = {
  normalizedTags: NormalizedClickHouseQueryTags;
  table: ReturnType<typeof clickHouseQueryTableLabel>;
  shape: ReturnType<typeof clickHouseQueryShape>;
  clickhouseService: ReturnType<typeof resolveClickhouseService>;
  callerDeadline: boolean;
};

export async function commandClickhouse(opts: {
  query: string;
  params?: Record<string, unknown> | undefined;
  clickhouseConfigs?: NodeClickHouseClientConfigOptions;
  tags?: ClickHouseQueryTags;
  queryId?: string;
  clickhouseSettings?: ClickHouseSettings;
  abortSignal?: AbortSignal;
  session_id?: string;
}): Promise<void> {
  return await instrumentAsync(
    { name: "clickhouse-command", spanKind: SpanKind.CLIENT },
    async (span) => {
      // https://opentelemetry.io/docs/specs/semconv/database/database-spans/
      span.setAttribute("ch.query.text", opts.query);
      span.setAttribute("db.system", "clickhouse");
      span.setAttribute("db.query.text", opts.query);
      span.setAttribute("db.operation.name", "COMMAND");
      const normalizedTags = normalizeClickHouseQueryTags(opts.tags);

      const res = await clickhouseClient(opts.clickhouseConfigs).command({
        query: opts.query,
        query_params: opts.params,
        ...(opts.session_id ? { session_id: opts.session_id } : {}),
        ...(opts.queryId ? { query_id: opts.queryId } : {}),
        ...(opts.abortSignal ? { abort_signal: opts.abortSignal } : {}),
        clickhouse_settings: {
          ...opts.clickhouseSettings,
          ...getLightweightDeleteModeOverride(
            opts.query,
            env.CLICKHOUSE_LIGHTWEIGHT_DELETE_MODE_EXCLUDED_TABLES,
          ),
          ...activeClickhouseRlsSettings(),
          log_comment: JSON.stringify(normalizedTags),
        },
      });
      // same logic as for prisma. we want to see queries in development
      if (env.NODE_ENV === "development") {
        logger.info(`clickhouse:query ${res.query_id} ${opts.query}`);
      }

      span.setAttribute("ch.queryId", res.query_id);
      for (const [key, value] of Object.entries(normalizedTags)) {
        span.setAttribute(`ch.tag.${key}`, value);
      }

      // add summary headers to the span. Helps to tune performance
      recordSummaryOnSpan(span, res.response_headers);
    },
  );
}

export {
  isProgressRow,
  isRow,
  isException,
  type RowOrProgress,
} from "@clickhouse/client";

export function parseClickhouseUTCDateTimeFormat(dateStr: string): Date {
  return new Date(`${dateStr.replace(" ", "T")}Z`);
}

export function clickhouseCompliantRandomCharacters() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let result = "";
  const randomArray = new Uint8Array(5);
  crypto.getRandomValues(randomArray);
  randomArray.forEach((number) => {
    result += chars[number % chars.length];
  });
  return result;
}
