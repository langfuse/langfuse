import {
  getS3EventStorageClient,
  logger,
  recordIncrement,
  SESSION_TRANSCRIPT_PREFIX,
  TRACE_TRANSCRIPT_PREFIX,
  TRANSCRIPT_RETENTION_MS,
} from "@langfuse/shared/src/server";
import { env } from "../../env";
import { PeriodicExclusiveRunner } from "../../utils/PeriodicExclusiveRunner";

const METRIC_PREFIX = "langfuse.events_dispatch.transcript_cleaner";

/** Pause after a full pass of both prefixes. */
const INTERVAL_MS = 60 * 60 * 1000;

/** Expired objects deleted per prefix per run. Checked between pages, so a run can exceed it by up to one list page. */
const MAX_DELETES_PER_RUN = 1_000;

/** Pages listed per prefix per run. A saved continuation token resumes that prefix in the next run. */
const MAX_PAGES_PER_RUN = 50;

/**
 * Deletes stored events-dispatch transcripts older than the retention window.
 *
 * These objects are not blob-storage references, so project and trace deletion
 * do not remove them. One worker holds the lock, pages through the trace and
 * then the session prefix, and deletes a bounded batch from each with the
 * shared event storage client.
 */
export class EventsDispatchTranscriptCleaner extends PeriodicExclusiveRunner {
  /** Where each prefix's unfinished pass resumes, keyed by list prefix. */
  private readonly continuationTokens = new Map<string, string>();

  protected get defaultIntervalMs(): number {
    return INTERVAL_MS;
  }

  constructor() {
    super({
      name: "EventsDispatchTranscriptCleaner",
      metricName: "events_dispatch_transcript_cleaner",
      lockKey: "langfuse:events-dispatch-transcript-cleaner",
      lockTtlSeconds: Math.ceil(INTERVAL_MS / 1000) + 300,
      onUnavailable: "fail",
    });
  }

  public override start(): void {
    logger.info(`Starting ${this.instanceName}`, {
      intervalMs: INTERVAL_MS,
      maxDeletesPerRun: MAX_DELETES_PER_RUN,
      retentionMs: TRANSCRIPT_RETENTION_MS,
    });
    super.start();
  }

  protected async execute(): Promise<number> {
    const nextDelay = await this.withLock(
      async () => {
        const deleted =
          (await this.deleteExpiredBatch(TRACE_TRANSCRIPT_PREFIX)) +
          (await this.deleteExpiredBatch(SESSION_TRANSCRIPT_PREFIX));
        if (this.continuationTokens.size > 0) return 0;
        if (deleted === 0) {
          logger.info(`${this.instanceName}: No expired transcripts`);
        }
        return this.defaultIntervalMs;
      },
      () => {
        recordIncrement(`${METRIC_PREFIX}.failures`, 1);
        return this.defaultIntervalMs;
      },
    );

    return nextDelay ?? this.defaultIntervalMs;
  }

  private async deleteExpiredBatch(transcriptPrefix: string): Promise<number> {
    const storage = getS3EventStorageClient(
      env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
    );
    const prefix = `${env.LANGFUSE_S3_EVENT_UPLOAD_PREFIX}${transcriptPrefix}`;
    const cutoff = Date.now() - TRANSCRIPT_RETENTION_MS;
    let deleted = 0;

    for (
      let page = 0;
      page < MAX_PAGES_PER_RUN && deleted < MAX_DELETES_PER_RUN;
      page++
    ) {
      await this.extendLockOnProgress();
      const requestedToken = this.continuationTokens.get(prefix);
      const listed = await storage.listFilePage({
        prefix,
        continuationToken: requestedToken,
      });
      const expired = listed.files
        .filter((file) => file.createdAt.getTime() <= cutoff)
        .map((file) => file.file);

      if (expired.length > 0) {
        await storage.deleteFiles(expired);
        deleted += expired.length;
        recordIncrement(`${METRIC_PREFIX}.files_deleted`, expired.length);
        logger.info(`${this.instanceName}: Deleted expired transcripts`, {
          count: expired.length,
          prefix,
        });
      }

      const nextToken = listed.continuationToken;
      if (!nextToken || nextToken === requestedToken) {
        this.continuationTokens.delete(prefix);
        break;
      }
      this.continuationTokens.set(prefix, nextToken);
    }

    return deleted;
  }
}
