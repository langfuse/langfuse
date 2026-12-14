/* oxlint-disable no-promise-executor-return -- baseline before rule enablement */
import { Job } from "bullmq";
import { prisma } from "@langfuse/shared/src/db";
import {
  QueueName,
  TQueueJobTypes,
  PostHogIntegrationProcessingQueue,
  logger,
  getTracesForAnalyticsIntegrations,
  getGenerationsForAnalyticsIntegrations,
  getScoresForAnalyticsIntegrations,
  getEventsForAnalyticsIntegrations,
  getCurrentSpan,
  validateWebhookURL,
  recordIncrement,
  dispatchProjectNotification,
  fetchWithSecureRedirects,
} from "@langfuse/shared/src/server";
import {
  buildAnalyticsRedirectOptions,
  hostnameForLog,
  rethrowIfOutboundValidationFailure,
} from "../analyticsIntegrationEgress";
import {
  transformTraceForPostHog,
  transformGenerationForPostHog,
  transformEventForPostHog,
  transformScoreForPostHog,
} from "./transformers";
import { buildPostHogIntegrationProcessingJob } from "./handlePostHogIntegrationSchedule";
import { decrypt } from "@langfuse/shared/encryption";
import { PostHog } from "posthog-node";
import { recordExportVolume } from "../../services/exportVolumeMetric";
import { isExportCaughtUp } from "../../services/exportStalenessMetric";
import { assertExportSourceWritable } from "../exportWriteModeGuard";
import {
  classifyCustomerFault,
  type CustomerFaultReason,
} from "../integrations/customerFaultClassification";
import { isFinalBullmqAttempt } from "../integrations/bullmqAttempts";
import { env, v4WritesToLegacyTables } from "../../env";

// Counter for PostHog integrations auto-disabled after a deterministic
// customer-config fault, tagged by `reason`. A classifier-regression
// mass-disable shows up as a spike in the non-SSRF buckets vs a near-zero
// baseline, separate from expected SSRF/abuse disables (mirrors blob's metric).
/** @internal */
export const POSTHOG_INTEGRATION_DISABLED_METRIC =
  "langfuse.posthog.integration_disabled.count";

// How long a host must keep answering 404 before the export is disabled. A
// self-hosted PostHog can 404 while it redeploys, longer than one run's retries.
/** @internal */
export const POSTHOG_NOT_FOUND_DISABLE_AFTER_MS = 6 * 60 * 60 * 1000;

// Stored in lastError while the integration stays enabled, and shown in the
// settings status section. Naming the host restarts the window on a host change.
/** @internal */
export const postHogNotFoundError = (host: string) =>
  `PostHog returned 404 for ${host}. This host does not accept PostHog events; check the PostHog host setting.`;

// Written on disable. It must not equal postHogNotFoundError(host): the
// re-enable keeps lastError, and time spent disabled must not count toward
// the next window.
/** @internal */
export const postHogNotFoundDisabledError = (host: string) =>
  `${postHogNotFoundError(host)} The export was disabled after the host kept returning 404 for ${POSTHOG_NOT_FOUND_DISABLE_AFTER_MS / 3_600_000} hours.`;

type PostHogExecutionConfig = {
  projectId: string;
  projectName: string;
  minTimestamp: Date;
  maxTimestamp: Date;
  decryptedPostHogApiKey: string;
  postHogHost: string;
  // First attempt uses ClickHouse `auto` join algorithm. We only fall back to
  // `grace_hash` (slower, but spills to disk) on retries so an OOM on the first
  // attempt recovers without manual intervention while healthy syncs stay fast.
  useGraceHash: boolean;
  // Shared accumulator for gzipped on-wire upload volume, written by the
  // fetch wrapper and read once the run succeeds.
  volume: { bytes: number };
  // Last error emitted by the shared PostHog client. The SDK reports
  // asynchronous delivery failures through this handler.
  sendError?: Error;
};

const postHogSettings = {
  flushAt: 1_000,
  // Keep enough headroom for events captured while an SDK flush is in flight.
  // Older posthog-node releases defaulted this to 1,000 and silently evicted
  // the oldest events when Langfuse produced a burst.
  maxQueueSize: 10_000,
};

const sleep = (ms: number) =>
  ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

const throwIfPostHogSendError = (config: PostHogExecutionConfig) => {
  if (config.sendError) throw config.sendError;
};

const flushPostHog = async (
  posthog: PostHog,
  config: PostHogExecutionConfig,
) => {
  await posthog.flush();
  throwIfPostHogSendError(config);
  await sleep(env.LANGFUSE_POSTHOG_FLUSH_DELAY_MS);
};

type PostHogClientOptions = NonNullable<
  ConstructorParameters<typeof PostHog>[1]
>;

// Wrap the SDK's fetch transport to count gzipped on-wire upload volume for
// the export-volume metric. Capture V0 uses /batch/ and the opt-in Capture V1
// mode uses /i/v1/analytics/events; feature-flag requests are excluded.
/** @internal */
export const countingFetch =
  (volume: { bytes: number }): PostHogClientOptions["fetch"] =>
  async (url, options) => {
    // Extend the existing V0 counter to cover the additional capture mode
    // supported by newer posthog-node releases.
    if (url.endsWith("/batch/") || url.endsWith("/i/v1/analytics/events")) {
      const body = options.body;
      if (typeof body === "string") {
        volume.bytes += Buffer.byteLength(body);
      } else if (body instanceof Uint8Array) {
        volume.bytes += body.byteLength;
      } else if (body instanceof Blob) {
        volume.bytes += body.size;
      } else {
        // The SDK sends gzipped Uint8Array bodies on Node; warn (rather than
        // silently counting 0) if a future SDK version uses another body type,
        // so the export-volume under-reporting is observable.
        logger.warn(
          `[POSTHOG] Unexpected capture body type "${typeof body}"; export volume under-reported`,
        );
      }
    }
    // Re-resolve and re-validate the destination IP at socket connect time: a
    // host that validated as public in the pre-check can rebind to a
    // private/loopback address before the socket opens (TOCTOU). Redirect
    // targets are re-validated with the same URL validator.
    const { response } = await fetchWithSecureRedirects(
      url,
      options as RequestInit,
      buildAnalyticsRedirectOptions("PostHog integration"),
    );
    return response;
  };

const processPostHogStream = async <T>(
  posthog: PostHog,
  config: PostHogExecutionConfig,
  stream: AsyncIterable<T>,
  streamName: "traces" | "generations" | "scores" | "events",
  transform: (value: T, projectId: string) => Parameters<PostHog["capture"]>[0],
) => {
  logger.info(
    `[POSTHOG] Sending ${streamName} for project ${config.projectId} to PostHog`,
  );

  let count = 0;
  for await (const value of stream) {
    throwIfPostHogSendError(config);
    count++;
    posthog.capture(transform(value, config.projectId));
    if (count % postHogSettings.flushAt === 0) {
      await flushPostHog(posthog, config);
      logger.info(
        `[POSTHOG] Sent ${count} ${streamName} to PostHog for project ${config.projectId}`,
      );
    }
  }
  if (count % postHogSettings.flushAt !== 0) {
    await flushPostHog(posthog, config);
  }
  logger.info(
    `[POSTHOG] Sent ${count} ${streamName} to PostHog for project ${config.projectId}`,
  );
};

const processPostHogTraces = async (
  posthog: PostHog,
  config: PostHogExecutionConfig,
) => {
  const traces = getTracesForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
    { useGraceHash: config.useGraceHash },
  );

  await processPostHogStream(
    posthog,
    config,
    traces,
    "traces",
    transformTraceForPostHog,
  );
};

const processPostHogGenerations = async (
  posthog: PostHog,
  config: PostHogExecutionConfig,
) => {
  const generations = getGenerationsForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
    { useGraceHash: config.useGraceHash },
  );

  await processPostHogStream(
    posthog,
    config,
    generations,
    "generations",
    transformGenerationForPostHog,
  );
};

const processPostHogScores = async (
  posthog: PostHog,
  config: PostHogExecutionConfig,
) => {
  const scores = getScoresForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
    {
      useGraceHash: config.useGraceHash,
      // events_only no longer writes the traces table (LFE-11009)
      traceAttributesSource: v4WritesToLegacyTables(env) ? "traces" : "events",
    },
  );

  await processPostHogStream(
    posthog,
    config,
    scores,
    "scores",
    transformScoreForPostHog,
  );
};

const processPostHogEvents = async (
  posthog: PostHog,
  config: PostHogExecutionConfig,
) => {
  const events = getEventsForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
  );

  await processPostHogStream(
    posthog,
    config,
    events,
    "events",
    transformEventForPostHog,
  );
};

export const handlePostHogIntegrationProjectJob = async (
  job: Job<TQueueJobTypes[QueueName.PostHogIntegrationProcessingQueue]>,
) => {
  const projectId = job.data.payload.projectId;

  const span = getCurrentSpan();
  if (span) {
    span.setAttribute("messaging.bullmq.job.input.jobId", job.data.id);
    span.setAttribute("messaging.bullmq.job.input.projectId", projectId);
  }

  logger.info(
    `[POSTHOG] Processing PostHog integration for project ${projectId}`,
  );

  // Fetch PostHog integration information for project
  const postHogIntegration = await prisma.posthogIntegration.findFirst({
    where: {
      projectId,
      enabled: true,
    },
    include: {
      project: {
        select: { name: true, createdAt: true },
      },
    },
  });

  if (!postHogIntegration) {
    logger.warn(
      `[POSTHOG] Enabled PostHog integration not found for project ${projectId}`,
    );
    return;
  }

  if (!postHogIntegration.project) {
    logger.warn(
      `[POSTHOG] Project not found for PostHog integration ${projectId}`,
    );
    return;
  }

  const runStartTime = new Date();

  try {
    // Validate PostHog hostname to prevent SSRF attacks before sending data.
    // Rewrap preserving { cause } so the single catch below can classify the
    // OutboundUrlValidationError off the chain.
    try {
      await validateWebhookURL(postHogIntegration.posthogHostName);
    } catch (error) {
      logger.error(
        `[POSTHOG] PostHog integration for project ${projectId} has invalid hostname: ${hostnameForLog(postHogIntegration.posthogHostName)}. Error: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new Error(
        `Invalid PostHog hostname for project ${projectId}: ${error instanceof Error ? error.message : "Unknown error"}`,
        { cause: error },
      );
    }

    // Resume from lastSyncAt. On first run, fall back to the project's
    // createdAt since no trace data can precede it.
    const minTimestamp =
      postHogIntegration.lastSyncAt || postHogIntegration.project.createdAt;
    const uncappedMaxTimestamp = new Date(Date.now() - 30 * 60 * 1000); // 30 minutes ago

    // Cap maxTimestamp at the next UTC day boundary after minTimestamp. Bounds
    // per-run work so a stuck integration (or a backfill on an older project)
    // does not re-scan an ever-growing window on each hourly retry, and aligns
    // with the toDate(...) ClickHouse partition/ordering keys for better
    // pruning. A run the cap cuts short queues the next window right away (see
    // below), so an export crossing midnight does not wait a full tick.
    const nextDayBoundary = new Date(
      Date.UTC(
        minTimestamp.getUTCFullYear(),
        minTimestamp.getUTCMonth(),
        minTimestamp.getUTCDate() + 1,
      ),
    );
    const maxTimestamp = new Date(
      Math.min(nextDayBoundary.getTime(), uncappedMaxTimestamp.getTime()),
    );

    if (maxTimestamp <= minTimestamp) {
      logger.info(
        `[POSTHOG] Skipping PostHog integration for project ${projectId}: empty sync window (min: ${minTimestamp.toISOString()}, max: ${maxTimestamp.toISOString()})`,
      );
      return;
    }

    logger.info(
      `[POSTHOG] Syncing project ${projectId} from ${minTimestamp.toISOString()} to ${maxTimestamp.toISOString()}`,
    );

    // Fetch relevant data and send it to PostHog
    const executionConfig: PostHogExecutionConfig = {
      projectId,
      projectName: postHogIntegration.project.name,
      minTimestamp,
      maxTimestamp,
      decryptedPostHogApiKey: decrypt(
        postHogIntegration.encryptedPosthogApiKey,
      ),
      postHogHost: postHogIntegration.posthogHostName,
      useGraceHash: job.attemptsMade > 0,
      volume: { bytes: 0 },
    };

    // Fail loudly before exporting empty data and advancing lastSyncAt
    // (LFE-10148, LFE-11009); the catch below logs and BullMQ retries.
    assertExportSourceWritable(
      postHogIntegration.exportSource,
      "Select the enriched observations export source in the PostHog integration settings.",
    );

    // Reuse one client and process streams sequentially so their aggregate
    // production rate cannot outrun the SDK's bounded queue.
    const posthog = new PostHog(executionConfig.decryptedPostHogApiKey, {
      host: executionConfig.postHogHost,
      ...postHogSettings,
      fetch: countingFetch(executionConfig.volume),
    });

    try {
      posthog.on("error", (error) => {
        logger.error(
          `[POSTHOG] Error sending data to PostHog for project ${projectId}: ${error}`,
        );
        executionConfig.sendError =
          error instanceof Error ? error : new Error(String(error));
      });

      // Always include scores
      await processPostHogScores(posthog, executionConfig);

      // Traces and observations - for TRACES_OBSERVATIONS and TRACES_OBSERVATIONS_EVENTS
      if (
        postHogIntegration.exportSource === "TRACES_OBSERVATIONS" ||
        postHogIntegration.exportSource === "TRACES_OBSERVATIONS_EVENTS"
      ) {
        await processPostHogTraces(posthog, executionConfig);
        await processPostHogGenerations(posthog, executionConfig);
      }

      // Events - for EVENTS and TRACES_OBSERVATIONS_EVENTS
      if (
        postHogIntegration.exportSource === "EVENTS" ||
        postHogIntegration.exportSource === "TRACES_OBSERVATIONS_EVENTS"
      ) {
        await processPostHogEvents(posthog, executionConfig);
      }
    } catch (processingError) {
      try {
        await posthog.shutdown();
      } catch (shutdownError) {
        logger.error(
          `[POSTHOG] Error shutting down PostHog client for project ${projectId} after export failure`,
          shutdownError,
        );
      }
      throw processingError;
    }

    await posthog.shutdown();
    throwIfPostHogSendError(executionConfig);

    const caughtUp = isExportCaughtUp({
      lastSyncAt: executionConfig.maxTimestamp,
      runStartTime,
    });

    // Update the last run information for the postHogIntegration record.
    // Clear any prior error state so a fixed + re-enabled integration reads as
    // healthy.
    await prisma.posthogIntegration.update({
      where: {
        projectId,
      },
      data: {
        lastSyncAt: executionConfig.maxTimestamp,
        lastError: null,
        lastErrorAt: null,
        ...(caughtUp ? { backfill: false } : {}),
      },
    });
    // Record gzipped on-wire export volume once the run has succeeded.
    recordExportVolume({
      integration: "posthog",
      bytes: executionConfig.volume.bytes,
      projectId,
    });
    logger.info(
      `[POSTHOG] PostHog integration processing complete for project ${projectId}`,
    );

    // The day cap stopped this run short of the live tail. Sync the rest now
    // rather than on the next scheduler tick. Backfills keep their pace of one
    // day per tick so a long history does not fill the queue.
    const stillBackfilling = postHogIntegration.backfill && !caughtUp;
    if (maxTimestamp < uncappedMaxTimestamp && !stillBackfilling) {
      await enqueuePostHogFollowUpSync(projectId, maxTimestamp);
    }
  } catch (error) {
    // A deterministic customer-config fault (a blocked hostname, a rejected
    // API key, or a host that is not a PostHog endpoint) can't succeed until
    // the customer fixes it.
    // Classify it, disable the integration, persist the error, notify once,
    // and RESOLVE (return) — a throw would increment the BullMQ `type:failed`
    // metric on every attempt and keep the Failures monitor lit for a fault
    // that will never clear on its own. Transient/infra faults stay on the
    // retry+alert path unchanged.
    const faultReason = classifyCustomerFault(error);
    const reason =
      faultReason === "endpoint_not_found"
        ? await confirmPersistentNotFound(job, error, postHogIntegration)
        : faultReason;
    const message = persistedErrorMessage(
      reason,
      error,
      postHogIntegration.posthogHostName,
    );

    if (faultReason === undefined) {
      await endNotFoundWindow(job, error, postHogIntegration);
    }

    if (reason === undefined) {
      // Defensive fallback: every code today either classifies above and
      // disables (including one raised on a redirect hop, reached through the
      // redirect error's `cause`) or is transient. An unrecognised block stays
      // terminal, but leaves the integration enabled to recover next run.
      rethrowIfOutboundValidationFailure(error, {
        logSubject: `[POSTHOG] Outbound send for project ${projectId}`,
        jobSubject: `PostHog integration for project ${projectId}`,
      });

      logger.error(
        `[POSTHOG] Error processing PostHog integration for project ${projectId}`,
        error,
      );
      throw error;
    }

    // Atomic disable: count === 1 means THIS worker flipped enabled true→false,
    // so the terminal notification fires exactly once even if a concurrent run
    // (distinct jobId, not queue-deduped) races the same fault. The host and
    // API key are part of the predicate so a run carrying stale config cannot
    // disable, or leave an error on, a host or key the customer corrected
    // mid-run — the fault we caught refers to a config that no longer exists,
    // and the next run re-evaluates. A failed write (e.g. DB unavailable)
    // throws, so BullMQ retries and reclassifies.
    const { count } = await prisma.posthogIntegration.updateMany({
      where: {
        projectId,
        enabled: true,
        posthogHostName: postHogIntegration.posthogHostName,
        encryptedPosthogApiKey: postHogIntegration.encryptedPosthogApiKey,
      },
      data: { enabled: false, lastError: message, lastErrorAt: new Date() },
    });
    if (count === 0) {
      // Already disabled by a concurrent run, the host or API key changed
      // under us, or the integration was deleted mid-run.
      logger.info(
        `[POSTHOG] Skipped disabling PostHog integration for project ${projectId}: already disabled, deleted, or host/API key changed mid-run`,
      );
      return;
    }

    recordIncrement(POSTHOG_INTEGRATION_DISABLED_METRIC, 1, { reason });
    logger.warn(
      `[POSTHOG] Disabled PostHog integration for project ${projectId} after a customer fault (reason=${reason}): ${message}`,
      { posthogDisableReason: reason, projectId },
    );
    // Awaited, not fire-and-forget: the job resolves immediately after this and
    // the integration is now disabled, so the scheduler (which only enqueues
    // enabled integrations) never revisits it. An interrupted dispatch would
    // leave the customer silently disabled with no notification and no retry.
    await notifyPostHogExportFailed(
      projectId,
      postHogIntegration.project.name,
      hostnameForLog(postHogIntegration.posthogHostName),
    );
    return;
  }
};

// Returns "endpoint_not_found" once this host has answered 404 on the final
// attempt of runs spanning POSTHOG_NOT_FOUND_DISABLE_AFTER_MS. The first such
// run records the start in lastError/lastErrorAt; a successful run clears it.
async function confirmPersistentNotFound(
  job: Job,
  error: unknown,
  integration: {
    projectId: string;
    posthogHostName: string;
    encryptedPosthogApiKey: string;
    lastError: string | null;
    lastErrorAt: Date | null;
  },
): Promise<"endpoint_not_found" | undefined> {
  if (!isFinalBullmqAttempt(job, error)) return undefined;

  const marker = postHogNotFoundError(integration.posthogHostName);
  if (integration.lastError === marker && integration.lastErrorAt) {
    const age = Date.now() - integration.lastErrorAt.getTime();
    return age >= POSTHOG_NOT_FOUND_DISABLE_AFTER_MS
      ? "endpoint_not_found"
      : undefined;
  }

  // Same predicate as the disable: a run with stale config records nothing.
  await prisma.posthogIntegration.updateMany({
    where: {
      projectId: integration.projectId,
      enabled: true,
      posthogHostName: integration.posthogHostName,
      encryptedPosthogApiKey: integration.encryptedPosthogApiKey,
    },
    data: { lastError: marker, lastErrorAt: new Date() },
  });
  return undefined;
}

// Bounded like blob's extractStorageErrorMessage: today's classified messages
// are short static strings, but persisted error text should not grow unbounded
// if a future classified path carries a large SDK body.
function persistedErrorMessage(
  reason: CustomerFaultReason | undefined,
  error: unknown,
  host: string,
): string {
  if (reason === "endpoint_not_found") {
    return postHogNotFoundDisabledError(host);
  }
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 1000);
}

// Only an unbroken series of 404 runs counts toward the window, so a run that
// ends on any other unclassified failure discards the recorded 404 start.
async function endNotFoundWindow(
  job: Job,
  error: unknown,
  integration: {
    projectId: string;
    posthogHostName: string;
    lastError: string | null;
  },
): Promise<void> {
  const marker = postHogNotFoundError(integration.posthogHostName);
  if (!isFinalBullmqAttempt(job, error) || integration.lastError !== marker) {
    return;
  }
  await prisma.posthogIntegration.updateMany({
    where: { projectId: integration.projectId, lastError: marker },
    data: { lastError: null, lastErrorAt: null },
  });
}

// Best effort: lastSyncAt has already advanced, so a failed enqueue only delays
// the next window until the scheduler's next tick and must not fail the run.
async function enqueuePostHogFollowUpSync(
  projectId: string,
  lastSyncAt: Date,
): Promise<void> {
  try {
    const queue = PostHogIntegrationProcessingQueue.getInstance();
    if (!queue) {
      throw new Error("PostHogIntegrationProcessingQueue not initialized");
    }
    const job = buildPostHogIntegrationProcessingJob(projectId, lastSyncAt);
    await queue.add(job.name, job.data, job.opts);
    logger.info(
      `[POSTHOG] Queued follow-up sync for project ${projectId} from ${lastSyncAt.toISOString()}`,
    );
  } catch (error) {
    logger.warn(
      `[POSTHOG] Failed to queue follow-up sync for project ${projectId}; the next scheduled run picks it up`,
      error,
    );
  }
}

// Terminal "export disabled" notification. Called at most once per broken
// integration, guarded by the atomic enabled true→false claim, so it needs no
// cooldown of its own (matching blob's disabled path, which also bypasses it).
// Swallows every failure: notification trouble must not turn the deliberate
// RESOLVE back into a job failure. projectName/host are passed in rather than
// re-read — the caller already holds them.
async function notifyPostHogExportFailed(
  projectId: string,
  projectName: string,
  host: string,
): Promise<void> {
  try {
    const settingsPath = `/project/${projectId}/settings/integrations/posthog`;
    await dispatchProjectNotification({
      projectId,
      event: {
        eventType: "posthog-export-failed",
        severity: "ALERT",
        projectId,
        projectName,
        // The integration is keyed by projectId (1:1); the host is the most
        // useful human label for the failing export destination.
        resourceId: projectId,
        resourceName: host || "PostHog integration",
        message: `The PostHog export for project "${projectName}" has been disabled after a configuration fault. This usually means the PostHog host is no longer reachable or valid, or PostHog rejected the API key. Once you have fixed it, simply re-enable the export in the integration settings and it will pick up right where it left off.`,
        url: env.NEXTAUTH_URL
          ? `${env.NEXTAUTH_URL}${settingsPath}`
          : undefined,
        disabled: true,
      },
    });
  } catch (error) {
    logger.error(
      `[POSTHOG] Failed to send failure notification for project ${projectId}`,
      error,
    );
  }
}
