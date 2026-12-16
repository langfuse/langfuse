import * as z from "zod";
import { TRPCError } from "@trpc/server";
import { UsageThresholdAlertPeriod } from "@langfuse/shared/src/db";
import {
  getUsageThresholdPeriodWindow,
  isUsageThresholdAlertTriggeredInPeriod,
} from "@langfuse/shared/src/server";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";

const MAX_USAGE_THRESHOLD = 1_000_000_000_000; // 1 trillion billable units

const usageThresholdAlertPeriodSchema = z.enum(UsageThresholdAlertPeriod);

const usageThresholdTitleSchema = z.string().trim().min(1).max(100);
const usageThresholdValueSchema = z
  .number()
  .int()
  .positive()
  .max(MAX_USAGE_THRESHOLD);

type SerializedUsageThresholdAlert = {
  id: string;
  orgId: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  threshold: number;
  period: UsageThresholdAlertPeriod;
  triggeredAt: Date | null;
  lastTriggeredPeriodStart: Date | null;
  isTriggeredInCurrentPeriod: boolean;
  currentPeriodStart: Date;
  createdAt: Date;
  updatedAt: Date;
};

const serializeAlert = (
  alert: {
    id: string;
    orgId: string;
    projectId: string | null;
    project?: { name: string } | null;
    title: string;
    threshold: bigint;
    period: UsageThresholdAlertPeriod;
    triggeredAt: Date | null;
    lastTriggeredPeriodStart: Date | null;
    createdAt: Date;
    updatedAt: Date;
  },
  org: { cloudBillingCycleAnchor: Date | null; createdAt: Date },
  now: Date,
): SerializedUsageThresholdAlert => {
  const { periodStart } = getUsageThresholdPeriodWindow(org, alert.period, now);
  return {
    id: alert.id,
    orgId: alert.orgId,
    projectId: alert.projectId,
    projectName: alert.project?.name ?? null,
    title: alert.title,
    threshold: Number(alert.threshold),
    period: alert.period,
    triggeredAt: alert.triggeredAt,
    lastTriggeredPeriodStart: alert.lastTriggeredPeriodStart,
    isTriggeredInCurrentPeriod: isUsageThresholdAlertTriggeredInPeriod(
      alert.lastTriggeredPeriodStart,
      periodStart,
    ),
    currentPeriodStart: periodStart,
    createdAt: alert.createdAt,
    updatedAt: alert.updatedAt,
  };
};

export const usageThresholdAlertRouter = createTRPCRouter({
  listByOrg: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organizationUsage:read",
        session: ctx.session,
      });

      const [org, alerts] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: input.orgId },
          select: { cloudBillingCycleAnchor: true, createdAt: true },
        }),
        ctx.prisma.usageThresholdAlert.findMany({
          where: { orgId: input.orgId },
          include: {
            project: {
              select: { name: true, deletedAt: true },
            },
          },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      if (!org) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Organization not found",
        });
      }

      const now = new Date();
      return alerts
        .filter((alert) => !alert.project || alert.project.deletedAt === null)
        .map((alert) => serializeAlert(alert, org, now));
    }),

  createForOrg: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        projectId: z.string().nullable().optional(),
        title: usageThresholdTitleSchema,
        threshold: usageThresholdValueSchema,
        period: usageThresholdAlertPeriodSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "usage-threshold-alerts",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organization:update",
        session: ctx.session,
      });

      const targetProjectId = input.projectId ?? null;
      if (targetProjectId) {
        const project = await ctx.prisma.project.findFirst({
          where: {
            id: targetProjectId,
            orgId: input.orgId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!project) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Project not found in organization",
          });
        }
      }

      const [org, created] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: input.orgId },
          select: { cloudBillingCycleAnchor: true, createdAt: true },
        }),
        ctx.prisma.usageThresholdAlert.create({
          data: {
            orgId: input.orgId,
            projectId: targetProjectId,
            title: input.title,
            threshold: BigInt(input.threshold),
            period: input.period,
          },
          include: {
            project: { select: { name: true } },
          },
        }),
      ]);

      const serialized = serializeAlert(
        created,
        org ?? { cloudBillingCycleAnchor: null, createdAt: new Date() },
        new Date(),
      );

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        ...(targetProjectId ? { projectId: targetProjectId } : {}),
        resourceType: "usageThresholdAlert",
        resourceId: created.id,
        action: "create",
        after: serialized,
      });

      return serialized;
    }),

  updateForOrg: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        id: z.string(),
        projectId: z.string().nullable().optional(),
        title: usageThresholdTitleSchema.optional(),
        threshold: usageThresholdValueSchema.optional(),
        period: usageThresholdAlertPeriodSchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "usage-threshold-alerts",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organization:update",
        session: ctx.session,
      });

      const existing = await ctx.prisma.usageThresholdAlert.findFirst({
        where: { id: input.id, orgId: input.orgId },
        include: { project: { select: { name: true } } },
      });

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Usage threshold alert not found",
        });
      }

      if (input.projectId) {
        const project = await ctx.prisma.project.findFirst({
          where: {
            id: input.projectId,
            orgId: input.orgId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!project) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Project not found in organization",
          });
        }
      }

      const scopeOrPeriodChanged =
        (input.period !== undefined && input.period !== existing.period) ||
        (input.projectId !== undefined &&
          input.projectId !== existing.projectId);

      const [org, updated] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: input.orgId },
          select: { cloudBillingCycleAnchor: true, createdAt: true },
        }),
        ctx.prisma.usageThresholdAlert.update({
          where: { id: input.id },
          data: {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.threshold !== undefined
              ? { threshold: BigInt(input.threshold) }
              : {}),
            ...(input.period !== undefined ? { period: input.period } : {}),
            ...(input.projectId !== undefined
              ? { projectId: input.projectId }
              : {}),
            ...(scopeOrPeriodChanged
              ? { triggeredAt: null, lastTriggeredPeriodStart: null }
              : {}),
          },
          include: { project: { select: { name: true } } },
        }),
      ]);

      const now = new Date();
      const orgForWindow = org ?? {
        cloudBillingCycleAnchor: null,
        createdAt: now,
      };
      const beforeSerialized = serializeAlert(existing, orgForWindow, now);
      const afterSerialized = serializeAlert(updated, orgForWindow, now);

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        ...(updated.projectId ? { projectId: updated.projectId } : {}),
        resourceType: "usageThresholdAlert",
        resourceId: updated.id,
        action: "update",
        before: beforeSerialized,
        after: afterSerialized,
      });

      return afterSerialized;
    }),

  deleteForOrg: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        id: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      // No entitlement check on delete so a downgraded org can always remove alerts.
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organization:update",
        session: ctx.session,
      });

      const existing = await ctx.prisma.usageThresholdAlert.findFirst({
        where: { id: input.id, orgId: input.orgId },
      });

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Usage threshold alert not found",
        });
      }

      await ctx.prisma.usageThresholdAlert.delete({
        where: { id: input.id },
      });

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        ...(existing.projectId ? { projectId: existing.projectId } : {}),
        resourceType: "usageThresholdAlert",
        resourceId: input.id,
        action: "delete",
        before: {
          ...existing,
          threshold: Number(existing.threshold),
        },
      });

      return { success: true };
    }),

  listByProject: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "alerts:read",
        session: ctx.session,
      });

      const [org, alerts] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: ctx.session.orgId },
          select: { cloudBillingCycleAnchor: true, createdAt: true },
        }),
        ctx.prisma.usageThresholdAlert.findMany({
          where: {
            orgId: ctx.session.orgId,
            projectId: input.projectId,
          },
          include: {
            project: { select: { name: true } },
          },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      if (!org) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Organization not found",
        });
      }

      const now = new Date();
      return alerts.map((alert) => serializeAlert(alert, org, now));
    }),

  createForProject: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        title: usageThresholdTitleSchema,
        threshold: usageThresholdValueSchema,
        period: usageThresholdAlertPeriodSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "usage-threshold-alerts",
        sessionUser: ctx.session.user,
        projectId: input.projectId,
      });
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "alerts:CUD",
        session: ctx.session,
      });

      const [org, created] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: ctx.session.orgId },
          select: { cloudBillingCycleAnchor: true, createdAt: true },
        }),
        ctx.prisma.usageThresholdAlert.create({
          data: {
            orgId: ctx.session.orgId,
            projectId: input.projectId,
            title: input.title,
            threshold: BigInt(input.threshold),
            period: input.period,
          },
          include: {
            project: { select: { name: true } },
          },
        }),
      ]);

      const serialized = serializeAlert(
        created,
        org ?? { cloudBillingCycleAnchor: null, createdAt: new Date() },
        new Date(),
      );

      await auditLog({
        session: ctx.session,
        orgId: ctx.session.orgId,
        projectId: input.projectId,
        resourceType: "usageThresholdAlert",
        resourceId: created.id,
        action: "create",
        after: serialized,
      });

      return serialized;
    }),

  updateForProject: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        id: z.string(),
        title: usageThresholdTitleSchema.optional(),
        threshold: usageThresholdValueSchema.optional(),
        period: usageThresholdAlertPeriodSchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoEntitlement({
        entitlement: "usage-threshold-alerts",
        sessionUser: ctx.session.user,
        projectId: input.projectId,
      });
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "alerts:CUD",
        session: ctx.session,
      });

      const existing = await ctx.prisma.usageThresholdAlert.findFirst({
        where: {
          id: input.id,
          orgId: ctx.session.orgId,
          projectId: input.projectId,
        },
        include: { project: { select: { name: true } } },
      });

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Usage threshold alert not found",
        });
      }

      const periodChanged =
        input.period !== undefined && input.period !== existing.period;

      const [org, updated] = await Promise.all([
        ctx.prisma.organization.findUnique({
          where: { id: ctx.session.orgId },
          select: { cloudBillingCycleAnchor: true, createdAt: true },
        }),
        ctx.prisma.usageThresholdAlert.update({
          where: { id: input.id },
          data: {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.threshold !== undefined
              ? { threshold: BigInt(input.threshold) }
              : {}),
            ...(input.period !== undefined ? { period: input.period } : {}),
            ...(periodChanged
              ? { triggeredAt: null, lastTriggeredPeriodStart: null }
              : {}),
          },
          include: { project: { select: { name: true } } },
        }),
      ]);

      const now = new Date();
      const orgForWindow = org ?? {
        cloudBillingCycleAnchor: null,
        createdAt: now,
      };
      const beforeSerialized = serializeAlert(existing, orgForWindow, now);
      const afterSerialized = serializeAlert(updated, orgForWindow, now);

      await auditLog({
        session: ctx.session,
        orgId: ctx.session.orgId,
        projectId: input.projectId,
        resourceType: "usageThresholdAlert",
        resourceId: updated.id,
        action: "update",
        before: beforeSerialized,
        after: afterSerialized,
      });

      return afterSerialized;
    }),

  deleteForProject: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        id: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      // No entitlement check on delete so a downgraded org can always remove alerts.
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "alerts:CUD",
        session: ctx.session,
      });

      const existing = await ctx.prisma.usageThresholdAlert.findFirst({
        where: {
          id: input.id,
          orgId: ctx.session.orgId,
          projectId: input.projectId,
        },
      });

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Usage threshold alert not found",
        });
      }

      await ctx.prisma.usageThresholdAlert.delete({
        where: { id: input.id },
      });

      await auditLog({
        session: ctx.session,
        orgId: ctx.session.orgId,
        projectId: input.projectId,
        resourceType: "usageThresholdAlert",
        resourceId: input.id,
        action: "delete",
        before: {
          ...existing,
          threshold: Number(existing.threshold),
        },
      });

      return { success: true };
    }),
});
