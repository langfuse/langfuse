import * as z from "zod";
import { parseDbOrg } from "@langfuse/shared";
import {
  getBillingCycleEnd,
  getBillingCycleStart,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";

import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";

import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { auditLog } from "@/src/features/audit-logs/auditLog";

const MAX_UNIT_THRESHOLD = 1_000_000_000_000;

const isUnitAlertsEnabledForOrg = (orgId: string) =>
  env.LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED === "true" ||
  env.LANGFUSE_CLOUD_UNIT_ALERTS_OPT_IN_ORG_IDS.includes(orgId);

export const spendAlertRouter = createTRPCRouter({
  getAlertConfig: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      const org = await ctx.prisma.organization.findUnique({
        where: { id: input.orgId },
      });
      if (!org) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Organization not found",
        });
      }

      const parsedOrg = parseDbOrg(org);
      const hasActiveSubscription = Boolean(
        parsedOrg.cloudConfig?.stripe?.activeSubscriptionId ??
        parsedOrg.cloudConfig?.clickhouse?.attachedPlanId,
      );

      if (hasActiveSubscription) {
        return {
          alertType: "SPEND" as const,
          currentPeriod: null,
        };
      }

      if (!isUnitAlertsEnabledForOrg(input.orgId)) {
        return {
          alertType: null,
          currentPeriod: null,
        };
      }

      const now = new Date();
      return {
        alertType: "UNITS" as const,
        currentPeriod: {
          start: getBillingCycleStart(org, now),
          end: getBillingCycleEnd(org, now),
        },
      };
    }),

  getSpendAlerts: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      // cloud-billing, not cloud-spend-alerts: a downgraded org can still see its alerts
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      const spendAlerts = await ctx.prisma.cloudSpendAlert.findMany({
        where: {
          orgId: input.orgId,
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      return spendAlerts.map((alert) => ({
        ...alert,
        thresholdUnits:
          alert.thresholdUnits !== null ? Number(alert.thresholdUnits) : null,
      }));
    }),

  createSpendAlert: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        title: z.string().min(1).max(100),
        type: z.enum(["SPEND", "UNITS"]).default("SPEND"),
        threshold: z.number().positive().max(1000000).optional(), // Max $1M USD
        thresholdUnits: z
          .number()
          .int()
          .positive()
          .max(MAX_UNIT_THRESHOLD)
          .optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-spend-alerts",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      if (input.type === "UNITS") {
        if (!isUnitAlertsEnabledForOrg(input.orgId)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Unit alerts are not enabled for this organization",
          });
        }
        if (input.thresholdUnits === undefined) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "thresholdUnits is required for unit alerts",
          });
        }
      } else if (input.threshold === undefined) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "threshold is required for spend alerts",
        });
      }

      const spendAlert = await ctx.prisma.cloudSpendAlert.create({
        data:
          input.type === "UNITS"
            ? {
                orgId: input.orgId,
                title: input.title,
                type: "UNITS",
                threshold: 0,
                thresholdUnits: BigInt(input.thresholdUnits!),
              }
            : {
                orgId: input.orgId,
                title: input.title,
                type: "SPEND",
                threshold: input.threshold!,
                thresholdUnits: null,
              },
      });

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "cloudSpendAlert",
        resourceId: spendAlert.id,
        action: "create",
        after: {
          ...spendAlert,
          thresholdUnits:
            spendAlert.thresholdUnits !== null
              ? Number(spendAlert.thresholdUnits)
              : null,
        },
      });

      return {
        ...spendAlert,
        thresholdUnits:
          spendAlert.thresholdUnits !== null
            ? Number(spendAlert.thresholdUnits)
            : null,
      };
    }),

  updateSpendAlert: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        id: z.string(),
        title: z.string().min(1).max(100).optional(),
        threshold: z.number().positive().max(1000000).optional(), // Max $1M USD
        thresholdUnits: z
          .number()
          .int()
          .positive()
          .max(MAX_UNIT_THRESHOLD)
          .optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "cloud-spend-alerts",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      // Check if spend alert exists and belongs to the organization
      const existingAlert = await ctx.prisma.cloudSpendAlert.findFirst({
        where: {
          id: input.id,
          orgId: input.orgId,
        },
      });

      if (!existingAlert) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Spend alert not found",
        });
      }

      if (
        existingAlert.type === "UNITS" &&
        !isUnitAlertsEnabledForOrg(input.orgId)
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Unit alerts are not enabled for this organization",
        });
      }

      const updateData: {
        title?: string;
        threshold?: number;
        thresholdUnits?: bigint;
        triggeredAt?: null;
      } = {};
      if (input.title !== undefined) updateData.title = input.title;
      if (existingAlert.type === "UNITS") {
        if (
          input.thresholdUnits !== undefined &&
          existingAlert.thresholdUnits !== BigInt(input.thresholdUnits)
        ) {
          updateData.thresholdUnits = BigInt(input.thresholdUnits);
          // A new limit may not have been crossed yet this period, so re-arm it.
          updateData.triggeredAt = null;
        }
      } else if (input.threshold !== undefined) {
        updateData.threshold = input.threshold;
      }

      const updatedAlert = await ctx.prisma.cloudSpendAlert.update({
        where: { id: input.id },
        data: updateData,
      });

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "cloudSpendAlert",
        resourceId: updatedAlert.id,
        action: "update",
        before: {
          ...existingAlert,
          thresholdUnits:
            existingAlert.thresholdUnits !== null
              ? Number(existingAlert.thresholdUnits)
              : null,
        },
        after: {
          ...updatedAlert,
          thresholdUnits:
            updatedAlert.thresholdUnits !== null
              ? Number(updatedAlert.thresholdUnits)
              : null,
        },
      });

      return {
        ...updatedAlert,
        thresholdUnits:
          updatedAlert.thresholdUnits !== null
            ? Number(updatedAlert.thresholdUnits)
            : null,
      };
    }),

  deleteSpendAlert: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        id: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      // cloud-billing, not cloud-spend-alerts: a downgraded org can still remove its alerts
      throwIfNoEntitlement({
        entitlement: "cloud-billing",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "langfuseCloudBilling:CRUD",
        session: ctx.session,
      });

      // Check if spend alert exists and belongs to the organization
      const existingAlert = await ctx.prisma.cloudSpendAlert.findFirst({
        where: {
          id: input.id,
          orgId: input.orgId,
        },
      });

      if (!existingAlert) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Spend alert not found",
        });
      }

      await ctx.prisma.cloudSpendAlert.delete({
        where: { id: input.id },
      });

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        resourceType: "cloudSpendAlert",
        resourceId: input.id,
        action: "delete",
        before: {
          ...existingAlert,
          thresholdUnits:
            existingAlert.thresholdUnits !== null
              ? Number(existingAlert.thresholdUnits)
              : null,
        },
      });

      return { success: true };
    }),
});
