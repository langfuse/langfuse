import { Job } from "bullmq";
import { prisma } from "@langfuse/shared/src/db";
import {
  QueueName,
  TQueueJobTypes,
  logger,
  getTracesForAnalyticsIntegrations,
  getGenerationsForAnalyticsIntegrations,
  getScoresForAnalyticsIntegrations,
  getEventsForAnalyticsIntegrations,
  getCurrentSpan,
  recordIncrement,
  classifyCustomerFault,
  dispatchProjectNotification,
  type CustomerFaultReason,
} from "@langfuse/shared/src/server";
import { decrypt } from "@langfuse/shared/encryption";
import { MixpanelApiError, MixpanelClient } from "./mixpanelClient";
import { recordExportVolume } from "../../services/exportVolumeMetric";
import { isExportCaughtUp } from "../../services/exportStalenessMetric";
import {
  transformTraceForMixpanel,
  transformGenerationForMixpanel,
  transformScoreForMixpanel,
  transformEventForMixpanel,
} from "./transformers";
import { env, v4WritesToLegacyTables } from "../../env";
import { assertExportSourceWritable } from "../exportWriteModeGuard";

/** @internal */
export const MIXPANEL_INTEGRATION_CUSTOMER_FAULT_METRIC =
  "langfuse.mixpanel.integration_customer_fault.count";

const sleep = (ms: number) =>
  ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

// Throttle exports after each flush so a single project sync cannot burst the
// target Mixpanel instance with an unbounded event rate (issue #12786).
const flushWithDelay = async (mixpanel: MixpanelClient) => {
  // flush() is a no-op on an empty batch, so only throttle when we actually
  // sent something. Avoids a wasted delay when the terminal flush has nothing
  // left to send (e.g. event count is an exact multiple of the flush size).
  const hadEvents = mixpanel.getBatchSize() > 0;
  await mixpanel.flush();
  if (hadEvents) {
    await sleep(env.LANGFUSE_MIXPANEL_FLUSH_DELAY_MS);
  }
};

type MixpanelExecutionConfig = {
  projectId: string;
  projectName: string;
  minTimestamp: Date;
  maxTimestamp: Date;
  decryptedMixpanelProjectToken: string;
  // Plain string at use time. The Mixpanel settings dropdown is currently the
  // only input that can set this (`api` | `api-eu` | `api-in`). If that ever
  // becomes free-form, `validateAnalyticsIntegrationUrl` (called from the
  // Mixpanel sender) is the remaining guard against IP-literal, credentialed,
  // and non-HTTP destinations — the connect-time DNS hook never fires for a
  // literal.
  mixpanelRegion: string;
  // First attempt uses ClickHouse `auto` join algorithm. We only fall back to
  // `grace_hash` (slower, but spills to disk) on retries so an OOM on the first
  // attempt recovers without manual intervention while healthy syncs stay fast.
  useGraceHash: boolean;
};

const processMixpanelTraces = async (
  mixpanel: MixpanelClient,
  config: MixpanelExecutionConfig,
) => {
  const traces = getTracesForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
    { useGraceHash: config.useGraceHash },
  );

  logger.info(
    `[MIXPANEL] Sending traces for project ${config.projectId} to Mixpanel`,
  );

  let count = 0;
  for await (const trace of traces) {
    count++;
    const event = transformTraceForMixpanel(trace, config.projectId);
    mixpanel.addEvent(event);

    if (count % 1000 === 0) {
      await flushWithDelay(mixpanel);
      logger.info(
        `[MIXPANEL] Sent ${count} traces to Mixpanel for project ${config.projectId}`,
      );
    }
  }
  await flushWithDelay(mixpanel);
  logger.info(
    `[MIXPANEL] Sent ${count} traces to Mixpanel for project ${config.projectId}`,
  );
};

const processMixpanelGenerations = async (
  mixpanel: MixpanelClient,
  config: MixpanelExecutionConfig,
) => {
  const generations = getGenerationsForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
    { useGraceHash: config.useGraceHash },
  );

  logger.info(
    `[MIXPANEL] Sending generations for project ${config.projectId} to Mixpanel`,
  );

  let count = 0;
  for await (const generation of generations) {
    count++;
    const event = transformGenerationForMixpanel(generation, config.projectId);
    mixpanel.addEvent(event);

    if (count % 1000 === 0) {
      await flushWithDelay(mixpanel);
      logger.info(
        `[MIXPANEL] Sent ${count} generations to Mixpanel for project ${config.projectId}`,
      );
    }
  }
  await flushWithDelay(mixpanel);
  logger.info(
    `[MIXPANEL] Sent ${count} generations to Mixpanel for project ${config.projectId}`,
  );
};

const processMixpanelScores = async (
  mixpanel: MixpanelClient,
  config: MixpanelExecutionConfig,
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

  logger.info(
    `[MIXPANEL] Sending scores for project ${config.projectId} to Mixpanel`,
  );

  let count = 0;
  for await (const score of scores) {
    count++;
    const event = transformScoreForMixpanel(score, config.projectId);
    mixpanel.addEvent(event);

    if (count % 1000 === 0) {
      await flushWithDelay(mixpanel);
      logger.info(
        `[MIXPANEL] Sent ${count} scores to Mixpanel for project ${config.projectId}`,
      );
    }
  }
  await flushWithDelay(mixpanel);
  logger.info(
    `[MIXPANEL] Sent ${count} scores to Mixpanel for project ${config.projectId}`,
  );
};

const processMixpanelEvents = async (
  mixpanel: MixpanelClient,
  config: MixpanelExecutionConfig,
) => {
  const events = getEventsForAnalyticsIntegrations(
    config.projectId,
    config.projectName,
    config.minTimestamp,
    config.maxTimestamp,
  );

  logger.info(
    `[MIXPANEL] Sending events for project ${config.projectId} to Mixpanel`,
  );

  let count = 0;
  for await (const analyticsEvent of events) {
    count++;
    const event = transformEventForMixpanel(analyticsEvent, config.projectId);
    mixpanel.addEvent(event);

    if (count % 1000 === 0) {
      await flushWithDelay(mixpanel);
      logger.info(
        `[MIXPANEL] Sent ${count} events to Mixpanel for project ${config.projectId}`,
      );
    }
  }
  await flushWithDelay(mixpanel);
  logger.info(
    `[MIXPANEL] Sent ${count} events to Mixpanel for project ${config.projectId}`,
  );
};

// Stored in lastError and sent to the customer. Includes Mixpanel's own
// explanation (e.g. the region hint on a 403), which the thrown message omits.
// Bounded because persisted error text should not grow with a provider body.
function persistedErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const detail = error instanceof MixpanelApiError ? error.detail : undefined;
  return (detail ? `${message}: ${detail}` : message).slice(0, 1000);
}

// A customer fault (a rejected project token, a project in another region)
// cannot clear on retry, so disable the integration, persist the error, notify
// once, and resolve instead of failing every run. The token/region predicate
// keeps a run with stale config from disabling credentials the customer
// corrected mid-run, and count === 1 means this run made the enabled
// true→false change, so the notification fires exactly once. A failed write
// rethrows so BullMQ retries and reclassifies.
const disableMixpanelIntegrationOnCustomerFault = async (
  mixpanelIntegration: {
    projectId: string;
    encryptedMixpanelProjectToken: string;
    mixpanelRegion: string;
    project: { name: string };
  },
  reason: CustomerFaultReason,
  error: unknown,
) => {
  const { projectId } = mixpanelIntegration;
  const message = persistedErrorMessage(error);
  const { count } = await prisma.mixpanelIntegration.updateMany({
    where: {
      projectId,
      enabled: true,
      encryptedMixpanelProjectToken:
        mixpanelIntegration.encryptedMixpanelProjectToken,
      mixpanelRegion: mixpanelIntegration.mixpanelRegion,
    },
    data: { enabled: false, lastError: message, lastErrorAt: new Date() },
  });
  if (count === 0) {
    logger.info(
      `[MIXPANEL] Skipped disabling Mixpanel integration for project ${projectId}: already disabled, deleted, or config changed mid-run`,
    );
    return;
  }
  logger.warn(
    `[MIXPANEL] Disabled Mixpanel integration for project ${projectId} after a customer fault (reason=${reason}): ${message}`,
    { mixpanelFaultReason: reason, projectId },
  );
  // Awaited: the job resolves right after this and the scheduler only enqueues
  // enabled integrations, so an interrupted dispatch would never be retried.
  await notifyMixpanelExportFailed(
    projectId,
    mixpanelIntegration.project.name,
    message,
  );
};

// Terminal "export disabled" notification, sent at most once per broken
// integration (guarded by the atomic disable above). Swallows every failure so
// notification trouble cannot turn the deliberate resolve into a job failure.
async function notifyMixpanelExportFailed(
  projectId: string,
  projectName: string,
  errorMessage: string,
): Promise<void> {
  try {
    const settingsPath = `/project/${projectId}/settings/integrations/mixpanel`;
    await dispatchProjectNotification({
      projectId,
      event: {
        eventType: "mixpanel-export-failed",
        severity: "ALERT",
        projectId,
        projectName,
        // The integration is keyed by projectId (1:1).
        resourceId: projectId,
        resourceName: "Mixpanel integration",
        message: `The Mixpanel export for project "${projectName}" has been disabled after a configuration fault. This usually means the selected Mixpanel region does not match where your Mixpanel project stores its data, or Mixpanel rejected the project token. Error from Mixpanel: "${errorMessage}" Once you have fixed it, simply re-enable the export in the integration settings and it will pick up right where it left off.`,
        url: env.NEXTAUTH_URL
          ? `${env.NEXTAUTH_URL}${settingsPath}`
          : undefined,
        disabled: true,
      },
    });
  } catch (error) {
    logger.error(
      `[MIXPANEL] Failed to send failure notification for project ${projectId}`,
      error,
    );
  }
}

export const handleMixpanelIntegrationProjectJob = async (
  job: Job<TQueueJobTypes[QueueName.MixpanelIntegrationProcessingQueue]>,
) => {
  const projectId = job.data.payload.projectId;

  const span = getCurrentSpan();
  if (span) {
    span.setAttribute("messaging.bullmq.job.input.jobId", job.data.id);
    span.setAttribute("messaging.bullmq.job.input.projectId", projectId);
  }

  logger.info(
    `[MIXPANEL] Processing Mixpanel integration for project ${projectId}`,
  );

  // Fetch Mixpanel integration information for project
  const mixpanelIntegration = await prisma.mixpanelIntegration.findFirst({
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

  if (!mixpanelIntegration) {
    logger.warn(
      `[MIXPANEL] Enabled Mixpanel integration not found for project ${projectId}`,
    );
    return;
  }

  if (!mixpanelIntegration.project) {
    logger.warn(
      `[MIXPANEL] Project not found for Mixpanel integration ${projectId}`,
    );
    return;
  }

  const runStartTime = new Date();

  try {
    // Resume from lastSyncAt. On first run, fall back to the project's
    // createdAt since no trace data can precede it.
    const minTimestamp =
      mixpanelIntegration.lastSyncAt || mixpanelIntegration.project.createdAt;
    const uncappedMaxTimestamp = new Date(Date.now() - 30 * 60 * 1000); // 30 minutes ago

    // Cap maxTimestamp at the next UTC day boundary after minTimestamp so a
    // lagging integration advances one day per run instead of re-reading an
    // ever-growing window until the ClickHouse query times out. Healthy
    // integrations are unaffected because uncappedMaxTimestamp wins whenever
    // the sync is within one day of present.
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
        `[MIXPANEL] Skipping Mixpanel integration for project ${projectId}: empty sync window (min: ${minTimestamp.toISOString()}, max: ${maxTimestamp.toISOString()})`,
      );
      return;
    }

    logger.info(
      `[MIXPANEL] Syncing project ${projectId} from ${minTimestamp.toISOString()} to ${maxTimestamp.toISOString()}`,
    );

    // Fetch relevant data and send it to Mixpanel
    const executionConfig: MixpanelExecutionConfig = {
      projectId,
      projectName: mixpanelIntegration.project.name,
      minTimestamp,
      maxTimestamp,
      decryptedMixpanelProjectToken: decrypt(
        mixpanelIntegration.encryptedMixpanelProjectToken,
      ),
      mixpanelRegion: mixpanelIntegration.mixpanelRegion,
      useGraceHash: job.attemptsMade > 0,
    };

    // Fail loudly before exporting empty data and advancing lastSyncAt
    // (LFE-10148, LFE-11009); the catch below logs and BullMQ retries.
    assertExportSourceWritable(
      mixpanelIntegration.exportSource,
      "Select the enriched observations export source in the Mixpanel integration settings.",
    );

    // Reuse a single client and run streams sequentially so the per-job export
    // rate stays bounded. Running the streams in parallel with one client each
    // produced an unbounded burst that overwhelmed the target (issue #12786).
    const mixpanel = new MixpanelClient({
      projectToken: executionConfig.decryptedMixpanelProjectToken,
      region: executionConfig.mixpanelRegion,
    });

    // Always include scores
    await processMixpanelScores(mixpanel, executionConfig);

    // Traces and observations - for TRACES_OBSERVATIONS and TRACES_OBSERVATIONS_EVENTS
    if (
      mixpanelIntegration.exportSource === "TRACES_OBSERVATIONS" ||
      mixpanelIntegration.exportSource === "TRACES_OBSERVATIONS_EVENTS"
    ) {
      await processMixpanelTraces(mixpanel, executionConfig);
      await processMixpanelGenerations(mixpanel, executionConfig);
    }

    // Events - for EVENTS and TRACES_OBSERVATIONS_EVENTS
    if (
      mixpanelIntegration.exportSource === "EVENTS" ||
      mixpanelIntegration.exportSource === "TRACES_OBSERVATIONS_EVENTS"
    ) {
      await processMixpanelEvents(mixpanel, executionConfig);
    }

    // Update the last run information for the mixpanelIntegration record.
    // Clear any prior error so a fixed and re-enabled integration reads as
    // healthy.
    await prisma.mixpanelIntegration.update({
      where: {
        projectId,
      },
      data: {
        lastSyncAt: executionConfig.maxTimestamp,
        lastError: null,
        lastErrorAt: null,
        ...(isExportCaughtUp({
          lastSyncAt: executionConfig.maxTimestamp,
          runStartTime,
        })
          ? { backfill: false }
          : {}),
      },
    });
    // Record gzipped on-wire export volume once the run has succeeded.
    recordExportVolume({
      integration: "mixpanel",
      bytes: mixpanel.getSerializedBytes(),
      projectId,
    });
    logger.info(
      `[MIXPANEL] Mixpanel integration processing complete for project ${projectId}`,
    );
  } catch (error) {
    const mixpanelFaultReason = classifyCustomerFault(error);
    if (mixpanelFaultReason !== undefined) {
      recordIncrement(MIXPANEL_INTEGRATION_CUSTOMER_FAULT_METRIC, 1, {
        reason: mixpanelFaultReason,
        attempt: job.attemptsMade,
      });
    }
    if (mixpanelFaultReason === undefined) {
      logger.error(
        `[MIXPANEL] Error processing Mixpanel integration for project ${projectId}`,
        {
          error,
          errorMessage: error instanceof Error ? error.message : String(error),
          errorStack: error instanceof Error ? error.stack : undefined,
          attempt: job.attemptsMade,
        },
      );
      throw error;
    }

    await disableMixpanelIntegrationOnCustomerFault(
      mixpanelIntegration,
      mixpanelFaultReason,
      error,
    );
  }
};
