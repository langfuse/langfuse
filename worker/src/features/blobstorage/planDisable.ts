import { prisma } from "@langfuse/shared/src/db";

export const PLAN_DISABLED_ERROR =
  "Scheduled blob storage exports are not included in your organization's plan. Upgrade the plan to re-enable the export, or delete the integration.";

export const AUDIT_LOG_EXPORT_PLAN_DISABLED_ERROR =
  "The audit log export is not included in your organization's plan. Upgrade the plan to re-enable the export, or delete it.";

// Selects the integration unless the scheduler disabled it for its plan. An
// export run that was already in flight must not replace that reason.
const unlessPlanDisabled = (integrationId: string) => ({
  id: integrationId,
  OR: [
    { enabled: true },
    { lastError: null },
    {
      lastError: {
        notIn: [PLAN_DISABLED_ERROR, AUDIT_LOG_EXPORT_PLAN_DISABLED_ERROR],
      },
    },
  ],
});

// Writes lastError unless the plan-disable reason is set.
export const setLastError = (integrationId: string, lastError: string) =>
  prisma.blobStorageIntegration.updateMany({
    where: unlessPlanDisabled(integrationId),
    data: { lastError, lastErrorAt: new Date() },
  });

// Clears lastError unless it is the plan-disable reason or was recorded after
// `since`, by a run that started later.
export const clearLastErrorRecordedBefore = (
  integrationId: string,
  since: Date,
) =>
  prisma.blobStorageIntegration.updateMany({
    where: {
      AND: [
        unlessPlanDisabled(integrationId),
        { OR: [{ lastErrorAt: null }, { lastErrorAt: { lt: since } }] },
      ],
    },
    data: { lastError: null, lastErrorAt: null },
  });
