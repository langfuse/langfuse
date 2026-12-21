import {
  CloudConfigSchema,
  hasEntitlementBasedOnPlan,
  mapStripeProductIdToPlan,
  type Entitlement,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  BlobStorageIntegrationProcessingQueue,
  getOrganizationPlanServerSide,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import {
  recordExportStaleness,
  windowClassFromBlobFrequency,
} from "../../services/exportStalenessMetric";
import {
  notifyBlobStorageExportFailed,
  type BlobExportTarget,
} from "./terminalExportError";
import {
  describeBlobExportOwner,
  getBlobExportOwnerFields,
  isProjectOwner,
} from "./manifest";
import { buildBlobExportJob } from "./exportRun";
import { BLOB_INTEGRATION_DISABLED_METRIC } from "./isCustomerFaultError";
import {
  AUDIT_LOG_EXPORT_PLAN_DISABLED_ERROR,
  PLAN_DISABLED_ERROR,
} from "./planDisable";
import { BLOB_STORAGE_DUE_TOLERANCE_MS } from "./exportWindow";

let legacyJobsDrained = false;

// An unknown plan keeps exporting: disabling a paying customer's export over a
// config we cannot read is worse than one more run. Unknown covers a cloudConfig
// that fails to parse, a ClickHouse Billing plan code dropped as unrecognized,
// and a Stripe product id missing from the product map. The plan resolver maps
// the last two to the free tier. A ClickHouse Billing org with an attached
// plan but no plan code is unknown too; one without either (cancelled or never
// subscribed) is a known free-tier org.
const isPlanUnknown = (cloudConfig: unknown): boolean => {
  const parsed = CloudConfigSchema.safeParse(cloudConfig ?? {});
  if (!parsed.success) return true;
  const config = parsed.data;
  if (config.plan) return false;
  if (config.clickhouse?.organizationId) {
    const rawPlanCode = (
      cloudConfig as { clickhouse?: { planCode?: unknown } } | null
    )?.clickhouse?.planCode;
    return (
      !config.clickhouse.planCode &&
      (rawPlanCode != null || Boolean(config.clickhouse.attachedPlanId))
    );
  }
  const productId = config.stripe?.activeProductId;
  return productId ? !mapStripeProductIdToPlan(productId) : false;
};

// A project export needs scheduled exports; an organization audit log export
// needs audit logs as well.
const isEntitledToExport = (
  target: BlobExportTarget,
  cloudConfig: unknown,
): boolean => {
  if (isPlanUnknown(cloudConfig)) {
    logger.warn(
      `[BLOB INTEGRATION] Unknown plan for ${describeBlobExportOwner(target)}; skipping plan check`,
    );
    return true;
  }
  const plan = getOrganizationPlanServerSide(
    CloudConfigSchema.parse(cloudConfig ?? {}),
  );
  const required: readonly Entitlement[] = isProjectOwner(target)
    ? ["scheduled-blob-exports"]
    : ["audit-logs", "scheduled-blob-exports"];
  return required.every((entitlement) =>
    hasEntitlementBasedOnPlan({ plan, entitlement }),
  );
};

// The organization's current cloud config, or null when the project or
// organization is gone.
const getCurrentCloudConfig = async (
  target: BlobExportTarget,
): Promise<{ cloudConfig: unknown } | null> => {
  if (isProjectOwner(target)) {
    const project = await prisma.project.findUnique({
      where: { id: target.projectId },
      select: { organization: { select: { cloudConfig: true } } },
    });
    return project ? { cloudConfig: project.organization.cloudConfig } : null;
  }
  const org = await prisma.organization.findUnique({
    where: { id: target.orgId },
    select: { cloudConfig: true },
  });
  return org ? { cloudConfig: org.cloudConfig } : null;
};

// The enabled true→false claim makes the metric and notification exactly-once
// when ticks overlap or a user toggles the integration concurrently.
const disableForMissingEntitlement = async (target: BlobExportTarget) => {
  // The tick's plan snapshot can be stale by now (earlier disables wait on
  // notifications); an org that upgraded meanwhile keeps its export.
  const current = await getCurrentCloudConfig(target);
  if (!current || isEntitledToExport(target, current.cloudConfig)) return;

  const disable = isProjectOwner(target)
    ? {
        lastError: PLAN_DISABLED_ERROR,
        missingFeature: "scheduled exports",
        disabledMessage: (projectName: string) =>
          `The blob storage export for project "${projectName}" has been disabled because your organization's plan no longer includes scheduled blob storage exports. To resume exporting, upgrade the plan and re-enable the export in the integration settings. You can also delete the integration there.`,
      }
    : {
        lastError: AUDIT_LOG_EXPORT_PLAN_DISABLED_ERROR,
        missingFeature: "the audit log export",
        disabledMessage: (orgName: string) =>
          `The audit log export for organization "${orgName}" has been disabled because your organization's plan no longer includes it. To resume exporting, upgrade the plan and re-enable the export in the audit log export settings. You can also delete the export there.`,
      };

  const { count } = await prisma.blobStorageIntegration.updateMany({
    where: { id: target.integrationId, enabled: true },
    data: {
      enabled: false,
      lastError: disable.lastError,
      lastErrorAt: new Date(),
    },
  });
  if (count !== 1) return;

  recordIncrement(BLOB_INTEGRATION_DISABLED_METRIC, 1, { reason: "plan" });
  logger.warn(
    `[BLOB INTEGRATION] Disabled blob storage integration for ${describeBlobExportOwner(target)}: plan no longer includes ${disable.missingFeature}`,
    { blobStorageDisableReason: "plan", ...getBlobExportOwnerFields(target) },
  );
  await notifyBlobStorageExportFailed(target, {
    disabledMessage: disable.disabledMessage,
  });
};

/** An enabled integration the scheduler considers this tick. */
type ScheduledExport = {
  target: BlobExportTarget;
  cloudConfig: unknown;
  lastSyncAt: Date | null;
  nextSyncAt: Date | null;
  exportFrequency: string;
  backfill: boolean;
};

// Returns the integrations whose plan includes their export and disables the
// rest. A failed disable is logged and leaves that integration out.
const disableUnentitledIntegrations = async (
  integrations: ScheduledExport[],
): Promise<ScheduledExport[]> => {
  const entitled: ScheduledExport[] = [];
  for (const integration of integrations) {
    if (isEntitledToExport(integration.target, integration.cloudConfig)) {
      entitled.push(integration);
      continue;
    }
    try {
      await disableForMissingEntitlement(integration.target);
    } catch (error) {
      logger.error(
        `[BLOB INTEGRATION] Failed to disable blob storage integration for ${describeBlobExportOwner(integration.target)} after a plan change`,
        error,
      );
    }
  }
  return entitled;
};

const SCHEDULE_SELECT = {
  id: true,
  lastSyncAt: true,
  backfill: true,
  nextSyncAt: true,
  exportFrequency: true,
} as const;

const findEnabledIntegrations = async (): Promise<ScheduledExport[]> => {
  const [projectRows, orgRows] = await Promise.all([
    prisma.blobStorageIntegration.findMany({
      select: {
        ...SCHEDULE_SELECT,
        projectId: true,
        project: {
          select: { organization: { select: { cloudConfig: true } } },
        },
      },
      where: { enabled: true, scope: "PROJECT" },
    }),
    prisma.blobStorageIntegration.findMany({
      select: {
        ...SCHEDULE_SELECT,
        orgId: true,
        org: { select: { cloudConfig: true } },
      },
      where: { enabled: true, scope: "ORGANIZATION" },
    }),
  ]);
  // The CHECK constraint gives every project row a project and every
  // organization row an organization; the checks narrow the optional relations.
  return [
    ...projectRows.flatMap(({ id, projectId, project, ...schedule }) =>
      projectId && project
        ? [
            {
              ...schedule,
              target: { integrationId: id, projectId },
              cloudConfig: project.organization.cloudConfig,
            },
          ]
        : [],
    ),
    ...orgRows.flatMap(({ id, orgId, org, ...schedule }) =>
      orgId && org
        ? [
            {
              ...schedule,
              target: { integrationId: id, orgId },
              cloudConfig: org.cloudConfig,
            },
          ]
        : [],
    ),
  ];
};

export const handleBlobStorageIntegrationSchedule = async () => {
  const now = new Date();

  const enabledIntegrations = await disableUnentitledIntegrations(
    await findEnabledIntegrations(),
  );

  for (const [integration, isProjectExport] of [
    ["blob_storage", true],
    ["audit_log_export", false],
  ] as const) {
    recordExportStaleness({
      integration,
      now,
      integrations: enabledIntegrations
        .filter((entry) => isProjectOwner(entry.target) === isProjectExport)
        .map((entry) => ({
          lastSyncAt: entry.lastSyncAt,
          window: windowClassFromBlobFrequency(entry.exportFrequency),
          backfill: entry.backfill,
        })),
    });
  }

  // This run's clock can read slightly before its scheduled time when another
  // worker promoted the job, so a nextSyncAt on this run must still count as due.
  const dueIntegrations = enabledIntegrations.filter(
    (integration) =>
      integration.lastSyncAt === null ||
      (integration.nextSyncAt !== null &&
        integration.nextSyncAt.getTime() <=
          now.getTime() + BLOB_STORAGE_DUE_TOLERANCE_MS),
  );

  if (dueIntegrations.length === 0) {
    logger.info("No blob storage integrations ready for sync");
    return;
  }

  const blobStorageIntegrationProcessingQueue =
    BlobStorageIntegrationProcessingQueue.getInstance();
  if (!blobStorageIntegrationProcessingQueue) {
    throw new Error("BlobStorageIntegrationProcessingQueue not initialized");
  }

  logger.info(
    `Scheduling ${dueIntegrations.length} blob storage integrations for sync`,
  );

  if (!legacyJobsDrained) {
    // One-time cleanup: remove failed jobs left over from before the
    // removeOnFail: true fix. These jobs block re-queuing due to jobId
    // deduplication.
    await blobStorageIntegrationProcessingQueue.clean(0, 0, "failed");
    legacyJobsDrained = true;
    logger.info(
      "[BLOB INTEGRATION] Drained legacy failed jobs from processing queue",
    );
  }

  await blobStorageIntegrationProcessingQueue.addBulk(
    dueIntegrations.map((integration) =>
      buildBlobExportJob(
        integration.target,
        integration.lastSyncAt?.toISOString() ?? "",
      ),
    ),
  );
};
