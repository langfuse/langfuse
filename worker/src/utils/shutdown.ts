/* eslint-disable @typescript-eslint/no-use-before-define */
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { ClickHouseClientManager, logger } from "@langfuse/shared/src/server";
import { disconnectAllRedisInstances } from "@langfuse/shared/src/server";

import { ClickhouseWriter } from "../services/ClickhouseWriter";
import { setSigtermReceived } from "../features/health";
import { server } from "../index";
import { WorkerManager } from "../queues/workerManager";
import {
  abortBlobExportsForShutdown,
  logInFlightBlobExportsOnShutdown,
} from "../features/blobstorage/inFlightExports";
import { abortActiveInAppAgentRuns } from "../features/in-app-agent/executeInAppAgentRun";
import { stopTopicRefitsForShutdown } from "../features/topics/refitShutdown";
import { prisma } from "@langfuse/shared/src/db";
import { BackgroundMigrationManager } from "../backgroundMigrations/backgroundMigrationManager";
import { shutdownInstrumentation } from "../instrumentation";
import {
  batchProjectCleaners,
  batchDataRetentionCleaners,
  mediaRetentionCleaner,
  inAppAgentRetentionCleaner,
  batchProjectMediaCleaner,
  batchProjectBlobCleaner,
  eventsDispatchTranscriptCleaner,
  batchTraceDeletionCleaner,
  traceDeleteBatchActionRunner,
  inAppAgentIntegrityRunner,
  haloAutomationScheduler,
  deletedMaskCleaner,
  auditLogRelay,
  queueMetricsRunner,
  monitorRunners,
  inAppAgentDlqRetryRunner,
  traceDispatcher,
  traceDispatchMetricsRunner,
  sessionDispatcher,
  sessionDispatchMetricsRunner,
  topicsNightlyRefitRunner,
} from "../app";

// Blob exports are aborted and re-queued only when a signal starts the drain.
// A fatal-error drain never re-queues, even if a signal follows (its closed
// health server makes the orchestrator send SIGTERM): an export that crashes
// the worker would otherwise loop across the fleet without ever failing.
let drainStartedBySignal = false;
let fatalDrainRequested = false;

export const onShutdown = async (signal: NodeJS.Signals) => {
  logger.info(`Received ${signal}, closing server...`);
  if (!drainPromise) {
    drainStartedBySignal = true;
    // Set before the drain's first await, so a fit process killed by the same signal is retried.
    stopTopicRefitsForShutdown();
  }
  await drainAndClose();
  if (drainStartedBySignal && !fatalDrainRequested) process.exit(0);
};

let drainPromise: Promise<void> | null = null;

// Flip readiness to unhealthy, stop accepting new work, drain in-flight jobs
// and flush pending writes, then close connections. Shared by the
// SIGTERM/SIGINT path and the fatal-error path; memoized so concurrent
// triggers reuse one drain instead of closing workers/connections twice.
export const drainAndClose = (fatal = false): Promise<void> => {
  if (fatal) fatalDrainRequested = true;
  if (!drainPromise) {
    drainPromise = runDrainAndClose();
  }
  return drainPromise;
};

const runDrainAndClose = async () => {
  setSigtermReceived();

  server?.close();
  logger.info("Server has been closed.");

  // Give in-flight dispatch up to five seconds before continuing shutdown.
  await Promise.all([traceDispatcher?.drain(), sessionDispatcher?.drain()]);

  // Stop batch project cleaners
  for (const cleaner of batchProjectCleaners) {
    cleaner.stop();
  }

  // Stop batch data retention cleaners
  for (const cleaner of batchDataRetentionCleaners) {
    cleaner.stop();
  }

  // Stop media retention cleaner
  mediaRetentionCleaner?.stop();
  inAppAgentRetentionCleaner?.stop();

  // Stop batch project media cleaner
  batchProjectMediaCleaner?.stop();

  // Stop batch project blob cleaner
  batchProjectBlobCleaner?.stop();

  // Stop events-dispatch transcript cleaner
  eventsDispatchTranscriptCleaner?.stop();

  // Stop batch trace deletion cleaner
  batchTraceDeletionCleaner?.stop();

  // Stop durable trace-delete batch action runner
  traceDeleteBatchActionRunner?.stop();

  inAppAgentIntegrityRunner?.stop();
  haloAutomationScheduler?.stop();

  // Stop deleted-mask cleaner
  deletedMaskCleaner?.stop();

  auditLogRelay?.stop();

  // Stop queue metrics runner
  queueMetricsRunner?.stop();
  traceDispatchMetricsRunner?.stop();
  sessionDispatchMetricsRunner?.stop();

  // Stop monitor runners
  for (const runner of monitorRunners) {
    runner.stop();
  }

  inAppAgentDlqRetryRunner?.stop();
  topicsNightlyRefitRunner?.stop();

  // Before closeWorkers(), while the registry is still populated (LFE-10388).
  logInFlightBlobExportsOnShutdown();
  // Abort running exports so closeWorkers() can re-queue their jobs instead
  // of waiting until ECS kills the task.
  if (drainStartedBySignal) abortBlobExportsForShutdown();

  // Abort in-flight agent loops at their next step boundary so closeWorkers()
  // does not wait out a full agent turn; each run finishes FAILED
  // (worker_shutdown) with its events flushed.
  abortActiveInAppAgentRuns();

  // Shutdown workers (https://docs.bullmq.io/guide/going-to-production#gracefully-shut-down-workers)
  await WorkerManager.closeWorkers();

  // Shutdown background migrations
  await BackgroundMigrationManager.close();

  // Flush all pending writes to Clickhouse AFTER closing ingestion queue worker that is writing to it
  await ClickhouseWriter.shutdownAll();
  logger.info("Clickhouse writer has been shut down.");

  await Promise.all([
    inAppAgentRetentionCleaner?.drain(5_000),
    inAppAgentIntegrityRunner?.drain(5_000),
    haloAutomationScheduler?.drain(5_000),
  ]);

  // Closes the shared client and every per-queue client in one pass. Each
  // queue holds its own client; without this they stay connected, retry
  // forever, and keep the event loop alive so the process never exits.
  const closedRedisConnections = disconnectAllRedisInstances();
  logger.info(
    `Redis connections have been closed (${closedRedisConnections} clients).`,
  );

  await prisma.$disconnect();
  logger.info("Prisma connection has been closed.");

  // Shutdown clickhouse connections
  await ClickHouseClientManager.getInstance().closeAllConnections();

  try {
    await shutdownInstrumentation();
  } catch (error) {
    logger.warn("OpenTelemetry shutdown failed", error);
  }

  logger.info("Shutdown complete, exiting process...");
};
