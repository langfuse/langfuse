import express from "express";
import cors from "cors";
import * as middlewares from "./middlewares";
import api from "./api";
import MessageResponse from "./interfaces/MessageResponse";

require("dotenv").config();

import {
  evalJobCreatorQueueProcessor,
  evalJobDatasetCreatorQueueProcessor,
  evalJobExecutorQueueProcessorBuilder,
  evalJobTraceCreatorQueueProcessor,
  llmAsJudgeExecutionQueueProcessorBuilder,
} from "./queues/evalQueue";
import { codeEvalExecutionQueueProcessorBuilder } from "./queues/codeEvalQueue";
import { batchExportQueueProcessor } from "./queues/batchExportQueue";
import { drainAndClose, onShutdown } from "./utils/shutdown";
import { installProcessErrorHandlers } from "@langfuse/shared/src/server";
import helmet from "helmet";
import { cloudUsageMeteringQueueProcessor } from "./queues/cloudUsageMeteringQueue";
import { cloudSpendAlertQueueProcessor } from "./queues/cloudSpendAlertQueue";
import { isChbConfigured } from "./ee/cloudSpendAlerts/chbApiClient";
import { cloudFreeTierUsageThresholdQueueProcessor } from "./queues/cloudFreeTierUsageThresholdQueue";
import { monitorQueueProcessor } from "./queues/monitorQueue";
import { inAppAgentRunQueueProcessor } from "./queues/inAppAgentRunQueue";
import { inAppAgentTaskPollQueueProcessor } from "./queues/inAppAgentTaskPollQueue";
import { WorkerManager } from "./queues/workerManager";
import {
  CoreDataS3ExportQueue,
  DataRetentionQueue,
  MeteringDataPostgresExportQueue,
  PostHogIntegrationQueue,
  MixpanelIntegrationQueue,
  QueueName,
  logger,
  BlobStorageIntegrationQueue,
  DeadLetterRetryQueue,
  IngestionQueue,
  SecondaryIngestionQueue,
  OtelIngestionQueue,
  SecondaryOtelIngestionQueue,
  TraceUpsertQueue,
  CloudFreeTierUsageThresholdQueue,
  CloudSpendAlertQueue,
  CloudUsageMeteringQueue,
  V4LegacyApiUsageQueue,
  EventPropagationQueue,
  EvalExecutionQueue,
  SecondaryEvalExecutionQueue,
  LLMAsJudgeExecutionQueue,
  CodeEvalExecutionQueue,
  TopicsTraceQueue,
} from "@langfuse/shared/src/server";
import { isEnterpriseLicenseAvailable } from "@langfuse/shared/src/server/ee/licenseCheck";
import {
  monitorProcessorTtl,
  monitorQueueMetricTags,
} from "@langfuse/shared/monitors/server";
import { IN_APP_AGENT_RUN_MAX_DURATION_MS } from "@langfuse/shared/in-app-agent/server/tunables";
import { env, v4WritesToEventsTable } from "./env";
import { isInAppAgentWorkerSurfaceEnabled } from "./features/in-app-agent/enablement";
import { ingestionQueueProcessorBuilder } from "./queues/ingestionQueue";
import { BackgroundMigrationManager } from "./backgroundMigrations/backgroundMigrationManager";
import { prisma } from "@langfuse/shared/src/db";
import { ClickhouseReadSkipCache } from "./utils/clickhouseReadSkipCache";
import { experimentCreateQueueProcessor } from "./queues/experimentQueue";
import { traceDeleteProcessor } from "./queues/traceDelete";
import { topicsTraceQueueProcessorBuilder } from "./queues/topicsTraceQueue";
import { eventsDispatchQueueProcessor } from "./queues/eventsDispatchQueue";
import { TraceDispatcher } from "./features/traceDispatch/traceDispatcher";
import { TraceDispatchMetricsRunner } from "./features/traceDispatch/TraceDispatchMetricsRunner";
import { SessionDispatcher } from "./features/sessionDispatch/sessionDispatcher";
import { SessionDispatchMetricsRunner } from "./features/sessionDispatch/SessionDispatchMetricsRunner";
import { isSessionDispatchEnabled } from "./features/sessionDispatch/config";
import { projectDeleteProcessor } from "./queues/projectDelete";
import {
  postHogIntegrationProcessingProcessor,
  postHogIntegrationProcessor,
} from "./queues/postHogIntegrationQueue";
import { v4LegacyApiUsageProcessor } from "./queues/v4LegacyApiUsageQueue";
import {
  mixpanelIntegrationProcessingProcessor,
  mixpanelIntegrationProcessor,
} from "./queues/mixpanelIntegrationQueue";
import {
  blobStorageIntegrationProcessingProcessor,
  blobStorageIntegrationProcessor,
} from "./queues/blobStorageIntegrationQueue";
import { coreDataS3ExportProcessor } from "./queues/coreDataS3ExportQueue";
import { meteringDataPostgresExportProcessor } from "./ee/meteringDataPostgresExport/handleMeteringDataPostgresExportJob";
import {
  dataRetentionProcessingProcessor,
  dataRetentionProcessor,
} from "./queues/dataRetentionQueue";
import { batchActionQueueProcessor } from "./queues/batchActionQueue";
import { scoreDeleteProcessor } from "./queues/scoreDelete";
import { DlqRetryService } from "./services/dlq/dlqRetryService";
import { entityChangeQueueProcessor } from "./queues/entityChangeQueue";
import { webhookProcessor, webhookQueueMetricTags } from "./queues/webhooks";
import { datasetDeleteProcessor } from "./queues/datasetDelete";
import { otelIngestionQueueProcessorBuilder } from "./queues/otelIngestionQueue";
import { eventPropagationProcessor } from "./queues/eventPropagationQueue";
import { notificationQueueProcessor } from "./queues/notificationQueue";
import {
  BatchProjectCleaner,
  BATCH_DELETION_TABLES,
} from "./features/batch-project-cleaner";
import {
  BatchDataRetentionCleaner,
  BATCH_DATA_RETENTION_TABLES,
} from "./features/batch-data-retention-cleaner";
import { MediaRetentionCleaner } from "./features/media-retention-cleaner";
import { InAppAgentRetentionCleaner } from "./features/in-app-agent-retention-cleaner";
import { BatchTraceDeletionCleaner } from "./features/batch-trace-deletion-cleaner";
import { BatchProjectMediaCleaner } from "./features/batch-project-media-cleaner";
import { BatchProjectBlobCleaner } from "./features/batch-project-blob-cleaner";
import { EventsDispatchTranscriptCleaner } from "./features/eventsDispatch/transcriptCleaner";
import { QueueMetricsRunner } from "./features/queue-metrics-runner";
import { MonitorRunner } from "./features/monitor-runner";
import { DeletedMaskCleaner } from "./features/deleted-mask-cleaner";
import { AuditLogRelay } from "./features/audit-log-relay";
import { TraceDeleteBatchActionRunner } from "./features/trace-delete-batch-action-runner";
import { InAppAgentIntegrityRunner } from "./features/in-app-agent-integrity-runner";
import { HaloAutomationScheduler } from "./features/in-app-agent/automationScheduler";
import { InAppAgentDlqRetryRunner } from "./features/in-app-agent-dlq-retry-runner";
import {
  topicsUpdateQueueProcessor,
  topicsWindowAssignmentQueueProcessor,
} from "./queues/topicsQueue";
import { topicsSetupQueueProcessor } from "./queues/topicsSetupQueue";
import { TopicsNightlyRefitRunner } from "./features/topics/nightlyRefit";
import {
  isEventsDispatchEnabled,
  eventsDispatchConfig,
} from "./features/eventsDispatch/config";

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());
app.get<{}, MessageResponse>("/", (req, res) => {
  res.json({
    message: "Langfuse Worker API 🚀",
  });
});

app.use("/api", api);

app.use(middlewares.notFound);
app.use(middlewares.errorHandler);

if (env.LANGFUSE_ENABLE_BACKGROUND_MIGRATIONS === "true") {
  // Will start background migrations without blocking the queue workers
  BackgroundMigrationManager.run().catch((err) => {
    logger.error("Error running background migrations", err);
  });
}

// Initialize ClickhouseReadSkipCache on container start
ClickhouseReadSkipCache.getInstance(prisma)
  .initialize()
  .catch((err) => {
    logger.error("Error initializing ClickhouseReadSkipCache", err);
  });

// The events-dispatch consumer host (worker-cpu) also runs the dispatcher that feeds it.
const eventsDispatchConsumerEnabled =
  isEventsDispatchEnabled() &&
  env.QUEUE_CONSUMER_EVENTS_DISPATCH_QUEUE_IS_ENABLED === "true";

export let traceDispatcher: TraceDispatcher | null = null;
if (eventsDispatchConsumerEnabled) {
  traceDispatcher = new TraceDispatcher();
  traceDispatcher.start();
}

// Consumed only on worker-cpu; Topics jobs it enqueues run on the main worker.
if (eventsDispatchConsumerEnabled) {
  WorkerManager.register(
    QueueName.EventsDispatch,
    eventsDispatchQueueProcessor,
    { concurrency: eventsDispatchConfig.consumerConcurrency },
  );
}

export let traceDispatchMetricsRunner: TraceDispatchMetricsRunner | null = null;
if (eventsDispatchConsumerEnabled) {
  traceDispatchMetricsRunner = new TraceDispatchMetricsRunner();
  traceDispatchMetricsRunner.start();
}

// Session batches go to the same queue; the dispatcher waits for an allowlisted project.
export let sessionDispatcher: SessionDispatcher | null = null;
export let sessionDispatchMetricsRunner: SessionDispatchMetricsRunner | null =
  null;
if (eventsDispatchConsumerEnabled && isSessionDispatchEnabled()) {
  sessionDispatcher = new SessionDispatcher();
  sessionDispatcher.start();
  sessionDispatchMetricsRunner = new SessionDispatchMetricsRunner();
  sessionDispatchMetricsRunner.start();
}

if (env.QUEUE_CONSUMER_TRACE_UPSERT_QUEUE_IS_ENABLED === "true") {
  // Register workers for all trace upsert queue shards
  const traceUpsertShardNames = TraceUpsertQueue.getShardNames();
  traceUpsertShardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName.TraceUpsert,
      evalJobTraceCreatorQueueProcessor,
      {
        concurrency: env.LANGFUSE_TRACE_UPSERT_WORKER_CONCURRENCY,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_CREATE_EVAL_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.CreateEvalQueue,
    evalJobCreatorQueueProcessor,
    {
      concurrency: env.LANGFUSE_EVAL_CREATOR_WORKER_CONCURRENCY,
      limiter: {
        // Process at most `max` jobs per `duration` milliseconds globally
        max: env.LANGFUSE_EVAL_CREATOR_WORKER_CONCURRENCY,
        duration: env.LANGFUSE_EVAL_CREATOR_LIMITER_DURATION,
      },
    },
  );
}

if (env.LANGFUSE_S3_CORE_DATA_EXPORT_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  CoreDataS3ExportQueue.getInstance();
  WorkerManager.register(
    QueueName.CoreDataS3ExportQueue,
    coreDataS3ExportProcessor,
  );
}

if (env.LANGFUSE_POSTGRES_METERING_DATA_EXPORT_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  MeteringDataPostgresExportQueue.getInstance();
  WorkerManager.register(
    QueueName.MeteringDataPostgresExportQueue,
    meteringDataPostgresExportProcessor,
    {
      limiter: {
        // Process at most `max` jobs per 30 seconds
        max: 1,
        duration: 30_000,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_TRACE_DELETE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.TraceDelete, traceDeleteProcessor, {
    concurrency: env.LANGFUSE_TRACE_DELETE_CONCURRENCY,
    // Same configuration as EvaluationExecution or
    // BlobStorageIntegrationProcessingQueue queue, see detailed comment there
    maxStalledCount: 3,
    lockDuration: 60000, // 60 seconds
    stalledInterval: 120000, // 120 seconds
    limiter: {
      // Process at most `max` delete jobs per 2 min
      max: env.LANGFUSE_TRACE_DELETE_CONCURRENCY,
      duration: env.LANGFUSE_CLICKHOUSE_TRACE_DELETION_CONCURRENCY_DURATION_MS,
    },
  });
}

if (env.QUEUE_CONSUMER_SCORE_DELETE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.ScoreDelete, scoreDeleteProcessor, {
    concurrency: env.LANGFUSE_SCORE_DELETE_CONCURRENCY,
    limiter: {
      // Process at most `max` delete jobs per 15 seconds
      max: env.LANGFUSE_SCORE_DELETE_CONCURRENCY,
      duration: env.LANGFUSE_CLICKHOUSE_TRACE_DELETION_CONCURRENCY_DURATION_MS,
    },
  });
}

if (env.QUEUE_CONSUMER_DATASET_DELETE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.DatasetDelete, datasetDeleteProcessor, {
    concurrency: env.LANGFUSE_DATASET_DELETE_CONCURRENCY,
    limiter: {
      max: env.LANGFUSE_DATASET_DELETE_CONCURRENCY,
      duration:
        env.LANGFUSE_CLICKHOUSE_DATASET_DELETION_CONCURRENCY_DURATION_MS,
    },
  });
}

if (env.QUEUE_CONSUMER_PROJECT_DELETE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.ProjectDelete, projectDeleteProcessor, {
    concurrency: env.LANGFUSE_PROJECT_DELETE_CONCURRENCY,
    limiter: {
      // Process at most `max` delete jobs per LANGFUSE_CLICKHOUSE_PROJECT_DELETION_CONCURRENCY_DURATION_MS (default 10 min)
      max: env.LANGFUSE_PROJECT_DELETE_CONCURRENCY,
      duration:
        env.LANGFUSE_CLICKHOUSE_PROJECT_DELETION_CONCURRENCY_DURATION_MS,
    },
  });
}

if (env.QUEUE_CONSUMER_DATASET_RUN_ITEM_UPSERT_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.DatasetRunItemUpsert,
    evalJobDatasetCreatorQueueProcessor,
    {
      concurrency: env.LANGFUSE_EVAL_CREATOR_WORKER_CONCURRENCY,
    },
  );
}

if (env.QUEUE_CONSUMER_EVAL_EXECUTION_QUEUE_IS_ENABLED === "true") {
  const shardNames = EvalExecutionQueue.getShardNames();
  shardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      evalJobExecutorQueueProcessorBuilder(true, shardName),
      {
        concurrency: env.LANGFUSE_EVAL_EXECUTION_WORKER_CONCURRENCY,
        // The default lockDuration is 30s and the lockRenewTime 1/2 of that.
        // We set it to 60s to reduce the number of lock renewals and also be less sensitive to high CPU wait times.
        // We also update the stalledInterval check to 120s from 30s default to perform the check less frequently.
        // Finally, we set the maxStalledCount to 3 (default 1) to perform repeated attempts on stalled jobs.
        lockDuration: 60000, // 60 seconds
        stalledInterval: 120000, // 120 seconds
        maxStalledCount: 3,
      },
    );
  });

  const llmAsJudgeShardNames = LLMAsJudgeExecutionQueue.getShardNames();
  llmAsJudgeShardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      llmAsJudgeExecutionQueueProcessorBuilder(shardName),
      {
        concurrency: env.LANGFUSE_LLM_AS_JUDGE_EXECUTION_WORKER_CONCURRENCY,
        lockDuration: 60000,
        stalledInterval: 120000,
        maxStalledCount: 3,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_CODE_EVAL_EXECUTION_QUEUE_IS_ENABLED === "true") {
  const codeEvalShardNames = CodeEvalExecutionQueue.getShardNames();
  codeEvalShardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      codeEvalExecutionQueueProcessorBuilder(shardName),
      {
        concurrency: env.LANGFUSE_CODE_EVAL_EXECUTION_WORKER_CONCURRENCY,
        lockDuration: 60000,
        stalledInterval: 120000,
        maxStalledCount: 3,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_TOPICS_TRACE_QUEUE_IS_ENABLED === "true") {
  TopicsTraceQueue.getShardNames().forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      topicsTraceQueueProcessorBuilder(shardName),
      {
        concurrency: env.LANGFUSE_TOPICS_TRACE_QUEUE_PROCESSING_CONCURRENCY,
        lockDuration: 60000,
        stalledInterval: 120000,
        maxStalledCount: 3,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_EVAL_EXECUTION_SECONDARY_QUEUE_IS_ENABLED === "true") {
  const shardNames = SecondaryEvalExecutionQueue.getShardNames();
  shardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      evalJobExecutorQueueProcessorBuilder(false, shardName),
      {
        concurrency:
          env.LANGFUSE_EVAL_EXECUTION_SECONDARY_QUEUE_PROCESSING_CONCURRENCY,
        lockDuration: 60000, // 60 seconds
        stalledInterval: 120000, // 120 seconds
        maxStalledCount: 3,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_BATCH_EXPORT_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.BatchExport, batchExportQueueProcessor, {
    concurrency: 1, // only 1 job at a time
    limiter: {
      // execute 1 batch export in 5 seconds to avoid overloading the DB
      max: 1,
      duration: 5_000,
    },
  });
}

if (env.QUEUE_CONSUMER_BATCH_ACTION_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.BatchActionQueue,
    batchActionQueueProcessor,
    {
      concurrency: 1, // only 1 job at a time
      limiter: {
        max: 1,
        duration: 5_000,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_OTEL_INGESTION_QUEUE_IS_ENABLED === "true") {
  // Register workers for all ingestion queue shards
  const shardNames = OtelIngestionQueue.getShardNames();
  shardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      otelIngestionQueueProcessorBuilder(true), // this might redirect to secondary queue
      {
        concurrency: env.LANGFUSE_OTEL_INGESTION_QUEUE_PROCESSING_CONCURRENCY,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_OTEL_INGESTION_SECONDARY_QUEUE_IS_ENABLED === "true") {
  const shardNames = SecondaryOtelIngestionQueue.getShardNames();
  shardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      otelIngestionQueueProcessorBuilder(false),
      {
        concurrency:
          env.LANGFUSE_OTEL_INGESTION_SECONDARY_QUEUE_PROCESSING_CONCURRENCY,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_INGESTION_QUEUE_IS_ENABLED === "true") {
  // Register workers for all ingestion queue shards
  const shardNames = IngestionQueue.getShardNames();
  shardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      ingestionQueueProcessorBuilder(true), // this might redirect to secondary queue
      {
        concurrency: env.LANGFUSE_INGESTION_QUEUE_PROCESSING_CONCURRENCY,
      },
    );
  });
}

if (env.QUEUE_CONSUMER_INGESTION_SECONDARY_QUEUE_IS_ENABLED === "true") {
  const shardNames = SecondaryIngestionQueue.getShardNames();
  shardNames.forEach((shardName) => {
    WorkerManager.register(
      shardName as QueueName,
      ingestionQueueProcessorBuilder(false),
      {
        concurrency:
          env.LANGFUSE_INGESTION_SECONDARY_QUEUE_PROCESSING_CONCURRENCY,
      },
    );
  });
}

if (
  env.QUEUE_CONSUMER_CLOUD_USAGE_METERING_QUEUE_IS_ENABLED === "true" &&
  env.STRIPE_SECRET_KEY
) {
  // Instantiate the queue to trigger scheduled jobs
  CloudUsageMeteringQueue.getInstance();

  WorkerManager.register(
    QueueName.CloudUsageMeteringQueue,
    cloudUsageMeteringQueueProcessor,
    {
      concurrency: 1,
      limiter: {
        // Process at most `max` jobs per 30 seconds
        max: 1,
        duration: 30_000,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_MONITOR_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.MonitorQueue, monitorQueueProcessor, {
    concurrency: env.LANGFUSE_MONITOR_QUEUE_PROCESSING_CONCURRENCY,
    // Scheduler is the only source of redelivery; disable BullMQ's stalled
    // recovery so the unified TTL pacing is uncontested.
    lockDuration: monitorProcessorTtl + 60_000,
    maxStalledCount: 0,
    metricTags: monitorQueueMetricTags,
  });
}

export let inAppAgentDlqRetryRunner: InAppAgentDlqRetryRunner | null = null;
export let topicsNightlyRefitRunner: TopicsNightlyRefitRunner | null = null;

if (env.QUEUE_CONSUMER_TOPICS_UPDATE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.TopicsUpdate, topicsUpdateQueueProcessor, {
    concurrency: 1,
  });
  // Setup ticks get their own queue so they never wait behind a fit.
  WorkerManager.register(QueueName.TopicsSetup, topicsSetupQueueProcessor, {
    concurrency: 5,
    // BullMQ counts stalls over a job's whole life; a setup clock ticks for up to an hour.
    maxStalledCount: 3,
  });
  topicsNightlyRefitRunner = new TopicsNightlyRefitRunner();
  topicsNightlyRefitRunner.start();
}

if (env.QUEUE_CONSUMER_TOPIC_ASSIGNMENT_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.TopicsWindowAssignment,
    topicsWindowAssignmentQueueProcessor,
    { concurrency: 1 },
  );
}

if (
  isInAppAgentWorkerSurfaceEnabled(
    env.QUEUE_CONSUMER_IN_APP_AGENT_RUN_QUEUE_IS_ENABLED,
  )
) {
  WorkerManager.register(
    QueueName.InAppAgentRunQueue,
    inAppAgentRunQueueProcessor,
    {
      concurrency: env.LANGFUSE_IN_APP_AGENT_RUN_QUEUE_PROCESSING_CONCURRENCY,
      // Postgres owns run correctness (claim CAS, heartbeat, reconcile);
      // BullMQ must never redeliver on its own, so stalled recovery is off
      // and the lock outlives the run-duration backstop.
      lockDuration: IN_APP_AGENT_RUN_MAX_DURATION_MS + 60_000,
      maxStalledCount: 0,
    },
  );

  inAppAgentDlqRetryRunner = new InAppAgentDlqRetryRunner();
  inAppAgentDlqRetryRunner.start();
}

// Polls MCP tasks Halo runs started and reports each one once it has ended.
if (
  isInAppAgentWorkerSurfaceEnabled(
    env.QUEUE_CONSUMER_IN_APP_AGENT_TASK_POLL_QUEUE_IS_ENABLED,
  )
) {
  WorkerManager.register(
    QueueName.InAppAgentTaskPollQueue,
    inAppAgentTaskPollQueueProcessor,
    {
      concurrency:
        env.LANGFUSE_IN_APP_AGENT_TASK_POLL_QUEUE_PROCESSING_CONCURRENCY,
    },
  );
}

// Cloud Spend Alert Queue: cloud only, and only where at least one billing
// provider can be reached — Stripe for legacy orgs, ClickHouse Billing for
// orgs billed through CHB.
if (
  env.QUEUE_CONSUMER_CLOUD_SPEND_ALERT_QUEUE_IS_ENABLED === "true" &&
  (env.STRIPE_SECRET_KEY || isChbConfigured())
) {
  // Instantiate the queue to trigger scheduled jobs — this is what installs
  // the hourly CHB fan-out. Without it the schedule only ever appeared as a
  // side effect of the Stripe metering job touching the same queue, so a
  // CHB-only deployment produced no fan-out at all.
  CloudSpendAlertQueue.getInstance();

  WorkerManager.register(
    QueueName.CloudSpendAlertQueue,
    cloudSpendAlertQueueProcessor,
    {
      concurrency: 20,
      limiter: {
        // Process at most 600 jobs per minute / 10 jobs per second for Stripe API rate limits
        // - stripe allows 100 ops / sec but we want to use a lower limit to account for 3 environments and other calls
        // - See: https://docs.stripe.com/rate-limits
        max: 900,
        duration: 60_000,
      },
    },
  );
}

// Free Tier Usage Threshold Queue: Only enable in cloud environment
if (
  env.QUEUE_CONSUMER_FREE_TIER_USAGE_THRESHOLD_QUEUE_IS_ENABLED === "true" &&
  env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION && // Only in cloud deployments
  env.STRIPE_SECRET_KEY
) {
  // Instantiate the queue to trigger scheduled jobs
  CloudFreeTierUsageThresholdQueue.getInstance();
  WorkerManager.register(
    QueueName.CloudFreeTierUsageThresholdQueue,
    cloudFreeTierUsageThresholdQueueProcessor,
    {
      concurrency: 1,
      limiter: {
        // Process at most `max` jobs per 30 seconds
        max: 1,
        duration: 30_000,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_EXPERIMENT_CREATE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.ExperimentCreate,
    experimentCreateQueueProcessor,
    {
      concurrency: env.LANGFUSE_EXPERIMENT_CREATOR_WORKER_CONCURRENCY,
    },
  );
}

if (env.QUEUE_CONSUMER_POSTHOG_INTEGRATION_QUEUE_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  PostHogIntegrationQueue.getInstance();

  WorkerManager.register(
    QueueName.PostHogIntegrationQueue,
    postHogIntegrationProcessor,
    {
      concurrency: 1,
    },
  );

  WorkerManager.register(
    QueueName.PostHogIntegrationProcessingQueue,
    postHogIntegrationProcessingProcessor,
    {
      concurrency: 1,
      // The default lockDuration is 30s and the lockRenewTime 1/2 of that.
      // We set it to 60s to reduce the number of lock renewals and also be less sensitive to high CPU wait times.
      // We also update the stalledInterval check to 120s from 30s default to perform the check less frequently.
      // Finally, we set the maxStalledCount to 3 (default 1) to perform repeated attempts on stalled jobs.
      lockDuration: 60000, // 60 seconds
      stalledInterval: 120000, // 120 seconds
      maxStalledCount: 3,
      limiter: {
        // Start at most one PostHog job globally per 5s (720 per hour). The
        // scheduler enqueues every enabled integration each hour, so this has
        // to stay above the integration count or the overflow slips to an
        // every-other-hour cadence.
        max: 1,
        duration: 5_000,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_V4_LEGACY_API_USAGE_QUEUE_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  V4LegacyApiUsageQueue.getInstance();

  WorkerManager.register(
    QueueName.V4LegacyApiUsageQueue,
    v4LegacyApiUsageProcessor,
    {
      concurrency: 1,
      limiter: {
        // The job scans system.query_log across all ClickHouse services;
        // never run it more than once per minute even if jobs pile up.
        max: 1,
        duration: 60_000,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_MIXPANEL_INTEGRATION_QUEUE_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  MixpanelIntegrationQueue.getInstance();

  WorkerManager.register(
    QueueName.MixpanelIntegrationQueue,
    mixpanelIntegrationProcessor,
    {
      concurrency: 1,
    },
  );

  WorkerManager.register(
    QueueName.MixpanelIntegrationProcessingQueue,
    mixpanelIntegrationProcessingProcessor,
    {
      concurrency: 1,
      limiter: {
        // Process at most one Mixpanel job globally per 10s.
        max: 1,
        duration: 10_000,
      },
      // The default lockDuration is 30s and the lockRenewTime 1/2 of that.
      // We set it to 60s to reduce the number of lock renewals and also be less sensitive to high CPU wait times.
      // We also update the stalledInterval check to 120s from 30s default to perform the check less frequently.
      // Finally, we set the maxStalledCount to 3 (default 1) to perform repeated attempts on stalled jobs.
      lockDuration: 60000, // 60 seconds
      stalledInterval: 120000, // 120 seconds
      maxStalledCount: 3,
    },
  );
}

if (env.QUEUE_CONSUMER_BLOB_STORAGE_INTEGRATION_QUEUE_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  BlobStorageIntegrationQueue.getInstance();

  WorkerManager.register(
    QueueName.BlobStorageIntegrationQueue,
    blobStorageIntegrationProcessor,
    {
      concurrency: 1,
    },
  );

  WorkerManager.register(
    QueueName.BlobStorageIntegrationProcessingQueue,
    blobStorageIntegrationProcessingProcessor,
    {
      concurrency: 1,
      // The default lockDuration is 30s and the lockRenewTime 1/2 of that.
      // We set it to 60s to reduce the number of lock renewals and also be less sensitive to high CPU wait times.
      // We also update the stalledInterval check to 120s from 30s default to perform the check less frequently.
      // Finally, we set the maxStalledCount to 3 (default 1) to perform repeated attempts on stalled jobs.
      lockDuration: 60000, // 60 seconds
      stalledInterval: 120000, // 120 seconds
      maxStalledCount: 3,
    },
  );
}

if (env.QUEUE_CONSUMER_DATA_RETENTION_QUEUE_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  DataRetentionQueue.getInstance();

  WorkerManager.register(QueueName.DataRetentionQueue, dataRetentionProcessor, {
    concurrency: 1,
  });

  WorkerManager.register(
    QueueName.DataRetentionProcessingQueue,
    dataRetentionProcessingProcessor,
    {
      concurrency: 1,
      limiter: {
        // Process at most `max` delete jobs per LANGFUSE_CLICKHOUSE_PROJECT_DELETION_CONCURRENCY_DURATION_MS (default 10 min)
        max: env.LANGFUSE_PROJECT_DELETE_CONCURRENCY,
        duration:
          env.LANGFUSE_CLICKHOUSE_PROJECT_DELETION_CONCURRENCY_DURATION_MS,
      },
    },
  );
}

if (env.QUEUE_CONSUMER_DEAD_LETTER_RETRY_QUEUE_IS_ENABLED === "true") {
  // Instantiate the queue to trigger scheduled jobs
  DeadLetterRetryQueue.getInstance();

  WorkerManager.register(
    QueueName.DeadLetterRetryQueue,
    DlqRetryService.retryDeadLetterQueue,
    {
      concurrency: 1,
    },
  );
}

if (env.QUEUE_CONSUMER_WEBHOOK_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(QueueName.WebhookQueue, webhookProcessor, {
    concurrency: env.LANGFUSE_WEBHOOK_QUEUE_PROCESSING_CONCURRENCY,
    metricTags: webhookQueueMetricTags,
  });
}

if (env.QUEUE_CONSUMER_ENTITY_CHANGE_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.EntityChangeQueue,
    entityChangeQueueProcessor,
    {
      concurrency: env.LANGFUSE_ENTITY_CHANGE_QUEUE_PROCESSING_CONCURRENCY,
    },
  );
}

// The event-propagation queue is required whenever we write to events_full
// (V4 WRITE_MODE in {dual, events_only}).
if (
  env.QUEUE_CONSUMER_EVENT_PROPAGATION_QUEUE_IS_ENABLED === "true" &&
  v4WritesToEventsTable(env)
) {
  // Instantiate the queue to trigger scheduled jobs
  EventPropagationQueue.getInstance();

  WorkerManager.register(
    QueueName.EventPropagationQueue,
    eventPropagationProcessor,
    {
      concurrency: 1,
    },
  );
}

if (env.QUEUE_CONSUMER_NOTIFICATION_QUEUE_IS_ENABLED === "true") {
  WorkerManager.register(
    QueueName.NotificationQueue,
    notificationQueueProcessor,
    {
      concurrency: 5, // Process up to 5 notification jobs concurrently
    },
  );
}

// Batch project cleaners for bulk deletion of ClickHouse data
export const batchProjectCleaners: BatchProjectCleaner[] = [];

if (env.LANGFUSE_BATCH_PROJECT_CLEANER_ENABLED === "true") {
  for (const table of BATCH_DELETION_TABLES) {
    // Only start the events table cleaners when V4 write mode targets events_full.
    if (
      (table !== "events_full" && table !== "events_core") ||
      v4WritesToEventsTable(env)
    ) {
      const cleaner = new BatchProjectCleaner(table);
      batchProjectCleaners.push(cleaner);
      cleaner.start();
    }
  }
}

// Batch data retention cleaners for bulk deletion of expired ClickHouse data
export const batchDataRetentionCleaners: BatchDataRetentionCleaner[] = [];

if (env.LANGFUSE_BATCH_DATA_RETENTION_CLEANER_ENABLED === "true") {
  for (const table of BATCH_DATA_RETENTION_TABLES) {
    // Only start the events table cleaners when V4 write mode targets events_full.
    if (
      (table !== "events_full" && table !== "events_core") ||
      v4WritesToEventsTable(env)
    ) {
      const cleaner = new BatchDataRetentionCleaner(table);
      batchDataRetentionCleaners.push(cleaner);
      cleaner.start();
    }
  }
}

// Assistant retention runs independently of ingestion retention mode and
// assistant enablement. Conversations with unfinished runs still need reconciliation.
export let inAppAgentRetentionCleaner: InAppAgentRetentionCleaner | null = null;
if (env.LANGFUSE_IN_APP_AGENT_RETENTION_CLEANER_ENABLED === "true") {
  inAppAgentRetentionCleaner = new InAppAgentRetentionCleaner();
  inAppAgentRetentionCleaner.start();
}

// Media retention cleaner for media files and blob storage
export let mediaRetentionCleaner: MediaRetentionCleaner | null = null;

if (env.LANGFUSE_BATCH_DATA_RETENTION_CLEANER_ENABLED === "true") {
  mediaRetentionCleaner = new MediaRetentionCleaner();
  mediaRetentionCleaner.start();
}

// Batch project media cleaner for S3 media cleanup of soft-deleted projects
export let batchProjectMediaCleaner: BatchProjectMediaCleaner | null = null;

if (
  env.LANGFUSE_BATCH_PROJECT_CLEANER_ENABLED === "true" &&
  env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET
) {
  batchProjectMediaCleaner = new BatchProjectMediaCleaner();
  batchProjectMediaCleaner.start();
}

// Batch project blob cleaner for ingestion event S3/ClickHouse cleanup of soft-deleted projects
export let batchProjectBlobCleaner: BatchProjectBlobCleaner | null = null;

if (
  env.LANGFUSE_BATCH_PROJECT_CLEANER_ENABLED === "true" &&
  env.LANGFUSE_ENABLE_BLOB_STORAGE_FILE_LOG === "true"
) {
  batchProjectBlobCleaner = new BatchProjectBlobCleaner();
  batchProjectBlobCleaner.start();
}

// Stored transcripts are not blob references, so project deletion does not
// remove them.
export let eventsDispatchTranscriptCleaner: EventsDispatchTranscriptCleaner | null =
  null;

if (env.LANGFUSE_EVENTS_DISPATCH_TRANSCRIPT_CLEANER_ENABLED === "true") {
  eventsDispatchTranscriptCleaner = new EventsDispatchTranscriptCleaner();
  eventsDispatchTranscriptCleaner.start();
}

// Batch trace deletion cleaner for supplementary trace deletion
export let batchTraceDeletionCleaner: BatchTraceDeletionCleaner | null = null;

if (env.LANGFUSE_BATCH_TRACE_DELETION_CLEANER_ENABLED === "true") {
  batchTraceDeletionCleaner = new BatchTraceDeletionCleaner();
  batchTraceDeletionCleaner.start();
}

// Durable trace-delete BatchAction runner
export let traceDeleteBatchActionRunner: TraceDeleteBatchActionRunner | null =
  null;

if (env.LANGFUSE_TRACE_DELETE_BATCH_ACTION_RUNNER_ENABLED === "true") {
  traceDeleteBatchActionRunner = new TraceDeleteBatchActionRunner();
  traceDeleteBatchActionRunner.start();
}

// Reconciles stale in-app agent runs that nobody reopened, then reports remainders.
export let inAppAgentIntegrityRunner: InAppAgentIntegrityRunner | null = null;

// Reconciliation must continue after assistant opt-out so unfinished runs
// cannot prevent retention forever. This runner never executes agent work.
if (env.LANGFUSE_IN_APP_AGENT_INTEGRITY_RUNNER_ENABLED !== "false") {
  inAppAgentIntegrityRunner = new InAppAgentIntegrityRunner();
  inAppAgentIntegrityRunner.start();
}

export let haloAutomationScheduler: HaloAutomationScheduler | null = null;

if (env.LANGFUSE_HALO_AUTOMATION_SCHEDULER_ENABLED === "true") {
  haloAutomationScheduler = new HaloAutomationScheduler();
  haloAutomationScheduler.start();
}

// ClickHouse deleted-mask cleaner for physically applying lightweight delete masks
export let deletedMaskCleaner: DeletedMaskCleaner | null = null;

if (env.LANGFUSE_CLICKHOUSE_DELETED_MASK_CLEANER_ENABLED === "true") {
  deletedMaskCleaner = new DeletedMaskCleaner();
  deletedMaskCleaner.start();
}

// Moves staged audit events from Postgres into ClickHouse audit_logs
export let auditLogRelay: AuditLogRelay | null = null;

// Web stages audit events only where audit logs are licensed: Langfuse Cloud,
// and self-hosted instances with an enterprise or government license.
if (
  isEnterpriseLicenseAvailable() &&
  env.LANGFUSE_AUDIT_LOG_RELAY_ENABLED === "true"
) {
  auditLogRelay = new AuditLogRelay();
  auditLogRelay.start();
}

// Queue metrics background reporter
export let queueMetricsRunner: QueueMetricsRunner | null = null;

if (env.LANGFUSE_QUEUE_METRICS_ENABLED === "true") {
  queueMetricsRunner = new QueueMetricsRunner();
  queueMetricsRunner.start();
}

// Monitor runners — one per shard
export const monitorRunners: MonitorRunner[] = [];

if (env.LANGFUSE_MONITOR_SCHEDULER_ENABLED === "true") {
  for (let i = 0; i < env.LANGFUSE_MONITOR_SCHEDULERS; i++) {
    const runner = new MonitorRunner(i, env.LANGFUSE_MONITOR_SCHEDULERS);
    monitorRunners.push(runner);
    runner.start();
  }
}

process.on("SIGINT", () => onShutdown("SIGINT"));
process.on("SIGTERM", () => onShutdown("SIGTERM"));

// On a fatal error (uncaught exception / unhandled rejection), drain in-flight
// jobs and flush pending writes before exiting instead of dying abruptly. A
// repeated fatal mid-drain forces an immediate exit.
installProcessErrorHandlers({
  onFatal: async () => {
    await drainAndClose();
  },
});

export default app;
