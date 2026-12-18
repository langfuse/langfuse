// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { logger, queryClickhouse } from "@langfuse/shared/src/server";
import { BLOB_STORAGE_SCHEDULER_INTERVAL_MINUTES } from "@langfuse/shared/src/server";
import { getOldestAuditLogInsertedAt } from "@langfuse/shared/src/server";
import { BlobStorageExportMode } from "@langfuse/shared";
import { resolveFirstExportStart } from "./firstExportStart";

/** @internal */
export const BLOB_STORAGE_LAG_BUFFER_MS = 20 * 60 * 1000; // 20-minute lag buffer
// When a catch-up run lands within this distance of the frontier, treat it as
// caught up rather than emitting a tiny trailing chunk. Object keys are truncated
// to whole-second precision (formatBlobExportTimestamp), so a sub-second remainder
// chunk can share a wall-clock second with the full-interval chunk it follows and
// silently overwrite that window's files and manifest. Suppressing the remainder
// removes the collision at its source; the deferred tail is picked up by the next
// scheduled run (its minTimestamp = lastSyncAt already covers it). Must be >= 1000ms
// (the key granularity) and well below any frequencyInterval so no meaningful data
// is deferred.

/** @internal */
export const BLOB_STORAGE_REMAINDER_COALESCE_MS = 1000;

export const getMinTimestampForExport = async (
  projectId: string,
  lastSyncAt: Date | null,
  exportMode: BlobStorageExportMode,
  exportStartDate: Date | null,
): Promise<Date> => {
  // If we have a lastSyncAt, use it (this is for subsequent exports)
  if (lastSyncAt) {
    return lastSyncAt;
  }

  // For a first FULL_HISTORY export, probe ClickHouse for the actual minimum
  // timestamp across every source table. This is the real data minimum, not
  // project createdAt: projects legitimately backfill data that predates the
  // project, and a full-history export must include it.
  let historicalMinTimestampMs: number | null = null;
  if (exportMode === BlobStorageExportMode.FULL_HISTORY) {
    try {
      const result = await queryClickhouse<{ min_timestamp: number | null }>({
        query: `
              SELECT min(toUnixTimestamp(ts)) * 1000 as min_timestamp
              FROM (
                SELECT min(timestamp) as ts
                FROM traces
                WHERE project_id = {projectId: String}

                UNION ALL

                SELECT min(start_time) as ts
                FROM observations
                WHERE project_id = {projectId: String}

                UNION ALL

                SELECT min(timestamp) as ts
                FROM scores
                WHERE project_id = {projectId: String}

                UNION ALL

                SELECT min(start_time) as ts
                FROM events_core
                WHERE project_id = {projectId: String}
                AND is_deleted = 0 -- match the events export query's visibility
              )
              WHERE ts > 0 -- Ignore 0 results (usually empty tables)
            `,
        params: { projectId },
      });

      const minTimestampValue = Number(result[0]?.min_timestamp);
      if (minTimestampValue && minTimestampValue > 0) {
        historicalMinTimestampMs = minTimestampValue;
      }
      logger.info(
        `[BLOB INTEGRATION] ClickHouse min_timestamp for project ${projectId}: ${historicalMinTimestampMs}`,
      );
    } catch (error) {
      logger.error(
        `[BLOB INTEGRATION] Error querying ClickHouse for minimum timestamp for project ${projectId}`,
        error,
      );
      throw new Error(`Failed to fetch minimum timestamp: ${error}`);
    }
  }

  return resolveFirstExportStart({
    exportMode,
    exportStartDate,
    historicalMinTimestampMs,
  });
};

/**
 * The event-time lower bound of every audit log export run, if any. Bounds
 * `FROM_TODAY` too, since a backfill inserts old events after the setup time.
 * A `FROM_TODAY` row without a start date counts from its creation.
 */
export const getAuditLogExportMinEventTimestamp = ({
  exportMode,
  exportStartDate,
  createdAt,
}: {
  exportMode: BlobStorageExportMode;
  exportStartDate: Date | null;
  createdAt: Date;
}): Date | undefined => {
  switch (exportMode) {
    case BlobStorageExportMode.FULL_HISTORY:
      return undefined;
    case BlobStorageExportMode.FROM_CUSTOM_DATE:
      return exportStartDate ?? undefined;
    case BlobStorageExportMode.FROM_TODAY:
      return exportStartDate ?? createdAt;
    default: {
      const _exhaustiveCheck: never = exportMode;
      throw new Error(`Invalid export mode: ${_exhaustiveCheck}`);
    }
  }
};

/**
 * The insert-time start of an audit log export run: after lastSyncAt, the
 * oldest matching event (`FULL_HISTORY`, `FROM_CUSTOM_DATE`) or the setup time
 * (`FROM_TODAY`). With no matching event yet it is now, so the run is skipped.
 */
export const getMinInsertedAtForAuditLogExport = async ({
  orgId,
  lastSyncAt,
  exportMode,
  exportStartDate,
  createdAt,
}: {
  orgId: string;
  lastSyncAt: Date | null;
  exportMode: BlobStorageExportMode;
  exportStartDate: Date | null;
  createdAt: Date;
}): Promise<Date> => {
  if (lastSyncAt) {
    return lastSyncAt;
  }
  switch (exportMode) {
    case BlobStorageExportMode.FROM_TODAY:
      return exportStartDate ?? createdAt;
    case BlobStorageExportMode.FULL_HISTORY:
    case BlobStorageExportMode.FROM_CUSTOM_DATE: {
      const oldest = await getOldestAuditLogInsertedAt({
        orgId,
        minEventTimestamp: getAuditLogExportMinEventTimestamp({
          exportMode,
          exportStartDate,
          createdAt,
        }),
      });
      logger.info(
        `[BLOB INTEGRATION] Oldest audit log insert time for organization ${orgId}: ${oldest?.toISOString() ?? "none"}`,
      );
      return oldest ?? new Date();
    }
    default: {
      const _exhaustiveCheck: never = exportMode;
      throw new Error(`Invalid export mode: ${_exhaustiveCheck}`);
    }
  }
};

/**
 * Get the frequency interval in milliseconds for a given export frequency.
 * This is used to chunk historic exports into manageable time windows.
 * @internal
 */
export const getFrequencyIntervalMs = (frequency: string): number => {
  switch (frequency) {
    case "every_20_minutes":
      return 20 * 60 * 1000; // 20 minutes
    case "hourly":
      return 60 * 60 * 1000; // 1 hour
    case "daily":
      return 24 * 60 * 60 * 1000; // 1 day
    case "weekly":
      return 7 * 24 * 60 * 60 * 1000; // 1 week
    default:
      throw new Error(`Unsupported export frequency: ${frequency}`);
  }
};

export const BLOB_STORAGE_SCHEDULER_INTERVAL_MS =
  BLOB_STORAGE_SCHEDULER_INTERVAL_MINUTES * 60 * 1000;

/** Clock difference between worker hosts that still counts as the same scheduler run. */
export const BLOB_STORAGE_DUE_TOLERANCE_MS = 60 * 1000;

/**
 * The scheduler run that exports the window starting at `nextWindowStart`: its
 * end plus the lag buffer and the due tolerance, rounded down to a run.
 */
export const getNextBlobExportSyncAt = (
  nextWindowStart: Date,
  frequencyIntervalMs: number,
): Date => {
  const readyAtMs =
    nextWindowStart.getTime() +
    frequencyIntervalMs +
    BLOB_STORAGE_LAG_BUFFER_MS +
    BLOB_STORAGE_DUE_TOLERANCE_MS;
  return new Date(readyAtMs - (readyAtMs % BLOB_STORAGE_SCHEDULER_INTERVAL_MS));
};

/** A run's half-open export window `[minTimestamp, maxTimestamp)`. */
export type BlobExportWindow = {
  minTimestamp: Date;
  maxTimestamp: Date;
  /** Where the window would end without the one-interval cap. */
  uncappedMaxTimestamp: Date;
  frequencyIntervalMs: number;
};

/**
 * Ends the window a lag buffer before now, and at most one export interval
 * after its start so a backlog exports in interval-sized chunks.
 */
export const getBlobExportWindow = ({
  minTimestamp,
  exportFrequency,
  now,
}: {
  minTimestamp: Date;
  exportFrequency: string;
  now: Date;
}): BlobExportWindow => {
  const uncappedMaxTimestamp = new Date(
    now.getTime() - BLOB_STORAGE_LAG_BUFFER_MS,
  );
  const frequencyIntervalMs = getFrequencyIntervalMs(exportFrequency);
  const maxTimestamp = new Date(
    Math.min(
      minTimestamp.getTime() + frequencyIntervalMs,
      uncappedMaxTimestamp.getTime(),
    ),
  );
  return {
    minTimestamp,
    maxTimestamp,
    uncappedMaxTimestamp,
    frequencyIntervalMs,
  };
};

/**
 * Whether the window reaches the lag buffer. A remainder below
 * BLOB_STORAGE_REMAINDER_COALESCE_MS counts as caught up (see the constant).
 */
export const isBlobExportWindowCaughtUp = (window: BlobExportWindow): boolean =>
  window.uncappedMaxTimestamp.getTime() - window.maxTimestamp.getTime() <
  BLOB_STORAGE_REMAINDER_COALESCE_MS;
