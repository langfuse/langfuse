import z from "zod";

import { BatchExport } from "@prisma/client";

import { singleFilterList } from "../../interfaces/filters";
import {
  isTopicFilter,
  TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE,
} from "../../topics";
import { orderBy } from "../../interfaces/orderBy";
import { BatchTableNames } from "../../interfaces/tableNames";
import {
  hasValidTracingSearchTypes,
  TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
  TracingSearchType,
} from "../../interfaces/search";

export enum BatchExportStatus {
  QUEUED = "QUEUED",
  PROCESSING = "PROCESSING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
  CANCELLED = "CANCELLED",
}

/** Interval at which the worker refreshes a running export's updatedAt. */
export const BATCH_EXPORT_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;

/** Age after which an untouched QUEUED/PROCESSING export stops blocking its user's next one. */
export const BATCH_EXPORT_ABANDONED_AFTER_MS =
  3 * BATCH_EXPORT_HEARTBEAT_INTERVAL_MS;

export enum BatchExportFileFormat {
  JSON = "JSON",
  CSV = "CSV",
  JSONL = "JSONL",
}

// Use shared BatchTableNames enum for consistency across batch operations
// Keep BatchExportTableName as alias for backward compatibility
export { BatchTableNames as BatchExportTableName };

export const exportOptions: Record<
  BatchExportFileFormat,
  {
    label: string;
    extension: string;
    fileType: string;
  }
> = {
  CSV: { label: "CSV", extension: "csv", fileType: "text/csv; charset=utf-8" },
  JSON: {
    label: "JSON",
    extension: "json",
    fileType: "application/json; charset=utf-8",
  },
  JSONL: {
    label: "JSONL",
    extension: "jsonl",
    fileType: "application/x-ndjson; charset=utf-8",
  },
} as const;

/** Row limits a user can pick for an export, smallest first. */
export const BATCH_EXPORT_ROW_LIMIT_OPTIONS = [
  10_000, 50_000, 100_000, 500_000, 1_000_000, 1_500_000,
] as const;

export const DEFAULT_BATCH_EXPORT_ROW_LIMIT: (typeof BATCH_EXPORT_ROW_LIMIT_OPTIONS)[number] = 100_000;

export const BatchExportQuerySchema = z
  .object({
    tableName: z.enum(BatchTableNames),
    filter: singleFilterList.nullable(),
    searchQuery: z.string().optional(),
    searchType: z.array(TracingSearchType).optional(),
    orderBy,
    limit: z.number().optional(),
    page: z.number().optional(),
    // Most rows the export writes. The worker caps it at its
    // BATCH_EXPORT_ROW_LIMIT, which also applies when it is absent.
    rowLimit: z.number().int().positive().optional(),
    // Snapshotted at dispatch time from the user's v4 beta flag. When true, the
    // sessions export reads from the ClickHouse events table instead of the
    // legacy traces path. Persisted in the job's query column so the worker reads
    // the snapshot, never the live user record.
    useEventsTable: z.boolean().optional(),
  })
  // Reject `datasets` at runtime, not by narrowing the `tableName` enum:
  // BatchExportQueryType is shared with the batch-action read stream (which
  // handles every table), so a narrowed type breaks the worker typecheck.
  .superRefine((query, ctx) => {
    if (!hasValidTracingSearchTypes(query)) {
      ctx.addIssue({
        code: "custom",
        path: ["searchType"],
        message: TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
      });
    }

    if ((query.filter ?? []).some(isTopicFilter)) {
      ctx.addIssue({
        code: "custom",
        path: ["filter"],
        message: TOPIC_FILTERS_IN_BATCH_JOBS_MESSAGE,
      });
    }

    if (query.tableName === BatchTableNames.Datasets) {
      ctx.addIssue({
        code: "custom",
        path: ["tableName"],
        message: "datasets cannot be exported",
      });
    }
  });

export type BatchExportQueryType = z.infer<typeof BatchExportQuerySchema>;

/** Shown when an events export carries a `positionInTrace` filter. */
export const POSITION_IN_TRACE_EXPORT_MESSAGE =
  "The 'Position in trace' filter is not supported for exports. Remove it and export again.";

export const CreateBatchExportSchema = z
  .object({
    projectId: z.string(),
    name: z.string(),
    query: BatchExportQuerySchema,
    format: z.enum(BatchExportFileFormat),
  })
  .superRefine(({ query }, ctx) => {
    // Only on create, so stored jobs stay valid; the worker caps the limit itself.
    if (
      query.rowLimit !== undefined &&
      !BATCH_EXPORT_ROW_LIMIT_OPTIONS.some(
        (option) => option === query.rowLimit,
      )
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["query", "rowLimit"],
        message: `Row limit must be one of ${BATCH_EXPORT_ROW_LIMIT_OPTIONS.join(", ")}`,
      });
    }

    // The worker's events export builder rejects stored jobs with this message.
    if (
      query.tableName === BatchTableNames.Events &&
      (query.filter ?? []).some((leaf) => leaf.type === "positionInTrace")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["query", "filter"],
        message: POSITION_IN_TRACE_EXPORT_MESSAGE,
      });
    }
  });

export const BatchExportSchema = z.object({
  id: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  projectId: z.string(),
  userId: z.string(),
  finishedAt: z.date().nullable(),
  expiresAt: z.date().nullable(),
  name: z.string(),
  status: z.enum(BatchExportStatus),
  query: BatchExportQuerySchema,
  format: z.enum(BatchExportFileFormat),
  url: z.string().nullable(),
  log: z.string().nullable(),
});

// Ensure that zod type matches the Prisma type
export type BatchExportType =
  z.infer<typeof BatchExportSchema> extends BatchExport
    ? z.infer<typeof BatchExportSchema>
    : never;
