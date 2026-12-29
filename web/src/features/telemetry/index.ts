import { VERSION } from "@/src/constants/VERSION";
import {
  SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG,
  ServerPosthog,
} from "@/src/features/posthog-analytics/ServerPosthog";
import {
  Prisma,
  prisma,
  type GatewayGuardrailAction,
  type GatewayGuardrailType,
} from "@langfuse/shared/src/db";
import { v4 as uuidv4 } from "uuid";
import {
  getDatasetRunItemCountsByProjectInCreationInterval,
  getDetectedClickHouseVersion,
  getObservationCountsByProjectInCreationInterval,
  getScoreCountsByProjectInCreationInterval,
  getTopicFacetSummaryCountsByProjectInCreationInterval,
  getTraceCountsByProjectInCreationInterval,
  getTracingCountsByProjectInCreationIntervalFromEventsTable,
  logger,
  getSelfHostedInstancePlanServerSide,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { hasEntitlementBasedOnPlan } from "@langfuse/shared";

// Interval between jobs in minutes
const JOB_INTERVAL_MINUTES = Prisma.raw("720"); // 12 hours

// Timeout for job in minutes, if job is not finished in this time, it will be retried
const JOB_TIMEOUT_MINUTES = Prisma.raw("10"); // 10 minutes

export const TELEMETRY_CRON_JOB_NAME = "telemetry";

/**
 * Whether this self-hosted deployment is configured to send telemetry.
 * Langfuse Cloud uses separate telemetry and always returns false.
 */
export function isSelfHostedTelemetryEnabled() {
  if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION !== undefined) return false;
  const plan = getSelfHostedInstancePlanServerSide();
  // Plans with the telemetry opt-out entitlement never send telemetry
  if (
    hasEntitlementBasedOnPlan({
      plan,
      entitlement: "self-host-telemetry-opt-out",
    })
  )
    return false;
  // TELEMETRY_ENABLED=false is ignored only for a recognized license key
  return !(env.TELEMETRY_ENABLED === "false" && plan === null);
}

// How often each web process checks whether the job is due. The job itself
// runs at most once per JOB_INTERVAL_MINUTES across all replicas.
const CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const FIRST_CHECK_DELAY_MS = 60 * 1000; // 1 minute

let schedulerStarted = false;

/**
 * Checks for a due telemetry job on a timer, so telemetry does not depend on
 * which routes a deployment's traffic or probes happen to hit.
 */
export function startTelemetryScheduler() {
  if (
    schedulerStarted ||
    process.env.NODE_ENV !== "production" ||
    !isSelfHostedTelemetryEnabled()
  )
    return;
  schedulerStarted = true;

  const check = () => {
    telemetry().catch(() => undefined);
  };
  setTimeout(check, FIRST_CHECK_DELAY_MS).unref();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}

export async function telemetry() {
  try {
    // Only run in prod
    if (process.env.NODE_ENV !== "production") return;
    if (!isSelfHostedTelemetryEnabled()) return;
    // Do not run in CI
    if (process.env.CI) return;

    // Check via db cron_jobs table if it is time to run job
    const job = await jobScheduler();

    if (job.shouldRunJob) {
      const { jobStartedAt, lastRun, clientId } = job;

      // Run telemetry job
      await posthogTelemetry({
        startTimeframe: lastRun,
        endTimeframe: jobStartedAt,
        clientId,
      });

      // Update cron_jobs table
      await prisma.cronJobs.update({
        where: { name: TELEMETRY_CRON_JOB_NAME },
        data: { lastRun: jobStartedAt, state: clientId, jobStartedAt: null },
      });
    }
  } catch (error) {
    // Catch all errors to be sure telemetry does not break the application
    logger.error("Telemetry, unexpected error:", error);
  }
}

/**
 * Checks if a job should be scheduled and returns the necessary information.
 * @returns A promise that resolves to an object with the following properties:
 * - shouldRunJob: A boolean indicating whether the job should be run.
 * - job_started_at: The timestamp when the job was started.
 * - last_run: The timestamp of the last run of the job, or null if it has never run.
 * - clientId: A unique clienId that identifies the host.
 */
async function jobScheduler(): Promise<
  | { shouldRunJob: false }
  | {
      shouldRunJob: true;
      jobStartedAt: Date;
      lastRun: Date | null;
      clientId: string;
    }
> {
  // Check if job should run, without a lock to not impact performance
  // "not exists" triggers when this is run for the very first time in a container
  const checkNoLock = await prisma.$queryRaw<Array<{ status: boolean }>>`
    SELECT (
      EXISTS (
        SELECT 1 
        FROM cron_jobs 
        WHERE name = 'telemetry' 
        AND (last_run IS NULL OR last_run <= (NOW() - INTERVAL '${JOB_INTERVAL_MINUTES} minute')) 
        AND (job_started_at IS NULL OR job_started_at <= (NOW() - INTERVAL '${JOB_TIMEOUT_MINUTES} minute'))
      )
      OR NOT EXISTS (
        SELECT 1 
        FROM cron_jobs 
        WHERE name = 'telemetry'
      ) 
    ) AS status;`;
  // Return if job should not run
  if (checkNoLock.length !== 1) {
    logger.error("Telemetry failed to check if job should run");
    return { shouldRunJob: false };
  }
  if (!checkNoLock[0]!.status) return { shouldRunJob: false };

  // Lock table and update job_started_at if no other job was created in the meantime
  const res = await prisma.$transaction([
    prisma.$executeRaw`LOCK TABLE cron_jobs IN SHARE ROW EXCLUSIVE MODE`,
    prisma.$queryRaw<
      Array<{
        name: string;
        last_run: Date | null;
        job_started_at: Date | null;
        state: string | null;
      }>
    >`INSERT INTO cron_jobs (name, last_run, job_started_at, state)
    VALUES ('telemetry', NULL, CURRENT_TIMESTAMP, NULL)
    ON CONFLICT (name) 
    DO UPDATE 
    SET job_started_at = CASE 
        WHEN (cron_jobs.last_run IS NULL OR cron_jobs.last_run <= (NOW() - INTERVAL '${JOB_INTERVAL_MINUTES} minutes')) 
          AND (cron_jobs.job_started_at IS NULL OR cron_jobs.job_started_at <= (NOW() - INTERVAL '${JOB_TIMEOUT_MINUTES} minutes'))
        THEN CURRENT_TIMESTAMP 
        ELSE cron_jobs.job_started_at 
        END
    WHERE cron_jobs.name = 'telemetry' 
      AND (cron_jobs.last_run IS NULL OR cron_jobs.last_run <= (NOW() - INTERVAL '${JOB_INTERVAL_MINUTES} minutes')) 
      AND (cron_jobs.job_started_at IS NULL OR cron_jobs.job_started_at <= (NOW() - INTERVAL '${JOB_TIMEOUT_MINUTES} minutes'))
    RETURNING *`,
  ]);
  const createJobLocked = res[1];

  // Other job was created in the meantime
  if (createJobLocked.length !== 1) {
    logger.error("Telemetry job is locked");
    return { shouldRunJob: false };
  }

  const jobStartedAt = createJobLocked[0]?.job_started_at ?? null;

  // should not happen
  if (!jobStartedAt) {
    logger.error("Telemetry failed to create job_started_at");
    return { shouldRunJob: false };
  }

  // set vars
  const lastRun = createJobLocked[0]?.last_run ?? null;
  const clientId = createJobLocked[0]?.state ?? uuidv4();

  return { shouldRunJob: true, jobStartedAt, lastRun, clientId };
}

/**
 * Counts traces, observations and AI gateway requests created in `[start, end)`
 * from the tables the worker writes: under `events_only` the legacy
 * traces/observations tables are empty, so the events table is the only
 * source. Gateway requests are reported only there: legacy tables do not mark
 * gateway rows, and in `dual` mode a second full events scan would cost too
 * much for these numbers.
 */
async function countTracing({ start, end }: { start: Date; end: Date }) {
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "events_only") {
    const counts =
      await getTracingCountsByProjectInCreationIntervalFromEventsTable({
        start,
        end,
      });
    return {
      countTraces: counts.reduce((acc, curr) => acc + curr.traces, 0),
      countObservations: counts.reduce(
        (acc, curr) => acc + curr.observations,
        0,
      ),
      countGatewayRequests: counts.reduce(
        (acc, curr) => acc + curr.gatewayRequests,
        0,
      ),
      countGatewayMcpRequests: counts.reduce(
        (acc, curr) => acc + curr.gatewayMcpRequests,
        0,
      ),
    };
  }

  const [traces, observations] = await Promise.all([
    getTraceCountsByProjectInCreationInterval({ start, end }),
    getObservationCountsByProjectInCreationInterval({ start, end }),
  ]);
  return {
    countTraces: traces.reduce((acc, curr) => acc + curr.count, 0),
    countObservations: observations.reduce((acc, curr) => acc + curr.count, 0),
    countGatewayRequests: undefined,
    countGatewayMcpRequests: undefined,
  };
}

async function posthogTelemetry({
  startTimeframe,
  endTimeframe,
  clientId,
}: {
  startTimeframe: Date | null;
  endTimeframe: Date;
  clientId: string;
}) {
  try {
    // Always Langfuse's telemetry project: neither TELEMETRY_ENABLED nor a
    // deployment's own NEXT_PUBLIC_POSTHOG_* decides where, or whether,
    // telemetry is sent; `isSelfHostedTelemetryEnabled` alone gates the job.
    const posthog = new ServerPosthog(SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG);
    // Count projects
    const totalProjects = await prisma.project.count({
      where: {
        deletedAt: null,
      },
    });

    // All existing AI gateway keys, including expired ones, not only those created in the timeframe
    const totalGatewayKeys = await prisma.gatewayApiKeyAssociation.count();

    // All existing AI gateway guardrails, grouped by type and action
    const gatewayGuardrailGroups = await prisma.gatewayGuardrail.groupBy({
      by: ["type", "action"],
      _count: {
        _all: true,
      },
    });
    const {
      totalGatewayGuardrails,
      gatewayGuardrailsByType,
      gatewayGuardrailsByAction,
    } = aggregateGatewayGuardrailCounts(gatewayGuardrailGroups);

    // Count traces, observations and AI gateway requests
    const {
      countTraces,
      countObservations,
      countGatewayRequests,
      countGatewayMcpRequests,
    } = await countTracing({
      start: startTimeframe ?? new Date(0),
      end: endTimeframe,
    });

    // Count scores
    const countScoresClickhouse =
      await getScoreCountsByProjectInCreationInterval({
        start: startTimeframe ?? new Date(0),
        end: endTimeframe,
      });
    const countScores = countScoresClickhouse.reduce(
      (acc, curr) => acc + curr.count,
      0,
    );

    // Count datasets
    const countDatasets = await prisma.dataset.count({
      where: {
        createdAt: {
          gte: startTimeframe?.toISOString(),
          lt: endTimeframe.toISOString(),
        },
      },
    });

    // Count dataset items
    const countDatasetItems = await prisma.datasetItem.count({
      where: {
        createdAt: {
          gte: startTimeframe?.toISOString(),
          lt: endTimeframe.toISOString(),
        },
      },
    });

    // Count dataset runs
    const countDatasetRuns = await prisma.datasetRuns.count({
      where: {
        createdAt: {
          gte: startTimeframe?.toISOString(),
          lt: endTimeframe.toISOString(),
        },
      },
    });

    const countDatasetRunItemsClickhouse =
      await getDatasetRunItemCountsByProjectInCreationInterval({
        start: startTimeframe ?? new Date(0),
        end: endTimeframe,
      });
    const countDatasetRunItems = countDatasetRunItemsClickhouse.reduce(
      (acc, curr) => acc + curr.count,
      0,
    );

    // Count Langfuse Assistant runs. Counted unconditionally: zero on an
    // instance that never enabled the Assistant is itself the answer.
    const countAssistantRuns = await prisma.inAppAgentRun.count({
      where: {
        createdAt: {
          gte: startTimeframe?.toISOString(),
          lt: endTimeframe.toISOString(),
        },
      },
    });

    // Count Topics facet summaries as billing does: all but those written without a model call.
    // Counted unconditionally, like Assistant runs: zero means no Topics usage.
    const countTopicFacetSummariesClickhouse =
      await getTopicFacetSummaryCountsByProjectInCreationInterval({
        start: startTimeframe ?? new Date(0),
        end: endTimeframe,
      });
    const countTopicFacetSummaries = countTopicFacetSummariesClickhouse.reduce(
      (acc, curr) => acc + curr.count,
      0,
    );

    // Domains (no PII)
    const domains = await prisma.$queryRaw<Array<{ domain: string }>>`
      SELECT
        substring(email FROM position('@' in email) + 1) as domain,
        count(id)::int as "userCount"
      FROM users
      WHERE email ILIKE '%@%'
      GROUP BY 1
      ORDER BY count(id) desc
      LIMIT 30
    `;

    posthog.capture({
      distinctId: "docker:" + clientId,
      event: "telemetry",
      properties: {
        langfuseVersion: VERSION,
        userDomains: domains,
        totalProjects: totalProjects,
        totalGatewayKeys: totalGatewayKeys,
        totalGatewayGuardrails: totalGatewayGuardrails,
        gatewayGuardrailsByType: gatewayGuardrailsByType,
        gatewayGuardrailsByAction: gatewayGuardrailsByAction,
        traces: countTraces,
        scores: countScores,
        observations: countObservations,
        datasets: countDatasets,
        datasetItems: countDatasetItems,
        datasetRuns: countDatasetRuns,
        datasetRunItems: countDatasetRunItems,
        assistantRuns: countAssistantRuns,
        topicFacetSummaries: countTopicFacetSummaries,
        // All recorded gateway calls, model and MCP; the next field is the MCP part.
        gatewayRequests: countGatewayRequests,
        gatewayMcpRequests: countGatewayMcpRequests,
        startTimeframe: startTimeframe?.toISOString(),
        endTimeframe: endTimeframe.toISOString(),
        eeLicenseKey: env.LANGFUSE_EE_LICENSE_KEY,
        langfuseCloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
        writeMode: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
        clickhouseVersion: getDetectedClickHouseVersion(),
        $set: {
          environment: process.env.NODE_ENV,
          userDomains: domains,
          docker: true,
          langfuseVersion: VERSION,
          writeMode: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
          clickhouseVersion: getDetectedClickHouseVersion(),
        },
      },
    });

    await posthog.shutdown();
  } catch (error) {
    logger.error(error);
  }
}

function aggregateGatewayGuardrailCounts(
  groups: Array<{
    type: GatewayGuardrailType;
    action: GatewayGuardrailAction;
    _count: { _all: number };
  }>,
) {
  let totalGatewayGuardrails = 0;
  const gatewayGuardrailsByType: Partial<Record<GatewayGuardrailType, number>> =
    {};
  const gatewayGuardrailsByAction: Partial<
    Record<GatewayGuardrailAction, number>
  > = {};

  for (const group of groups) {
    const count = group._count._all;
    totalGatewayGuardrails += count;
    gatewayGuardrailsByType[group.type] =
      (gatewayGuardrailsByType[group.type] ?? 0) + count;
    gatewayGuardrailsByAction[group.action] =
      (gatewayGuardrailsByAction[group.action] ?? 0) + count;
  }

  return {
    totalGatewayGuardrails,
    gatewayGuardrailsByType,
    gatewayGuardrailsByAction,
  };
}
