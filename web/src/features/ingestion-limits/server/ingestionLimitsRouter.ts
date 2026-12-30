import { z } from "zod";
import {
  ForbiddenError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import {
  checkIngestionLimits,
  getIngestionLimitsUsage,
  invalidateCachedApiKeys,
  isIngestionLimitsEnabled,
  type ActiveIngestionLimit,
} from "@langfuse/shared/src/server";
import { type PrismaClient } from "@langfuse/shared/src/db";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import {
  hasOrganizationAccess,
  throwIfNoOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  hasProjectAccess,
  throwIfNoProjectAccess,
} from "@/src/features/rbac/utils/checkProjectAccess";
import { auditLog } from "@/src/features/audit-logs/auditLog";

const IngestionLimitIntervalSchema = z.enum(["DAILY", "WEEKLY", "MONTHLY"]);

const LimitValueSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);

type PrismaIngestionLimitRow = {
  id: string;
  orgId: string;
  projectId: string | null;
  interval: "DAILY" | "WEEKLY" | "MONTHLY";
  limitValue: bigint;
  enforcedByOrg: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function toActiveLimit(row: PrismaIngestionLimitRow): ActiveIngestionLimit {
  return {
    id: row.id,
    orgId: row.orgId,
    projectId: row.projectId,
    interval: row.interval,
    limitValue: Number(row.limitValue),
    enforcedByOrg: row.enforcedByOrg,
  };
}

async function enrichWithUsage<T extends PrismaIngestionLimitRow>(rows: T[]) {
  const active = rows.map(toActiveLimit);
  const usages = await getIngestionLimitsUsage(active);
  const usageById = new Map(usages.map((u) => [u.limitId, u]));

  return rows.map((row) => {
    const usage = usageById.get(row.id);
    return {
      id: row.id,
      orgId: row.orgId,
      projectId: row.projectId,
      interval: row.interval,
      limitValue: Number(row.limitValue),
      enforcedByOrg: row.enforcedByOrg,
      currentUnits: usage?.currentUnits ?? 0,
      resetsAtIso: usage?.resetsAtIso ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

/**
 * Limits are cached with each API key's auth context. Marking the entries
 * invalidated, unlike deleting them, also stops a request that read the old
 * limits just before the change from caching them again.
 */
async function invalidateCachedLimits(prisma: PrismaClient, orgId: string) {
  const apiKeys = await prisma.apiKey.findMany({
    where: { OR: [{ orgId }, { project: { orgId } }] },
    select: { fastHashedSecretKey: true, publicKey: true },
  });
  await invalidateCachedApiKeys(apiKeys);
}

function throwIfIngestionLimitsDisabled(orgId: string) {
  if (!isIngestionLimitsEnabled(orgId)) {
    throw new ForbiddenError(
      "Ingestion limits are not enabled for this organization.",
    );
  }
}

const organizationLimitsProcedure = protectedOrganizationProcedure.use(
  ({ ctx, next }) => {
    throwIfIngestionLimitsDisabled(ctx.session.orgId);
    return next();
  },
);

const projectLimitsProcedure = protectedProjectProcedure.use(
  ({ ctx, next }) => {
    throwIfIngestionLimitsDisabled(ctx.session.orgId);
    return next();
  },
);

export const ingestionLimitsRouter = createTRPCRouter({
  isEnabled: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(({ input }) => isIngestionLimitsEnabled(input.orgId)),

  listByOrg: organizationLimitsProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organizationUsage:read",
        session: ctx.session,
      });

      const [limits, projects] = await Promise.all([
        ctx.prisma.ingestionLimit.findMany({
          where: { orgId: input.orgId },
          orderBy: [{ projectId: "asc" }, { interval: "asc" }],
        }),
        ctx.prisma.project.findMany({
          where: { orgId: input.orgId, deletedAt: null },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
      ]);

      const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
      const enriched = await enrichWithUsage(limits);

      return {
        orgLimits: enriched.filter((l) => l.projectId === null),
        projectLimits: enriched.flatMap(({ projectId, ...limit }) =>
          projectId === null
            ? []
            : [
                {
                  ...limit,
                  projectId,
                  projectName: projectNameById.get(projectId) ?? projectId,
                },
              ],
        ),
        projects,
      };
    }),

  upsertOrgLimit: organizationLimitsProcedure
    .input(
      z.object({
        orgId: z.string(),
        projectId: z.string().nullable().default(null),
        interval: IngestionLimitIntervalSchema,
        limitValue: LimitValueSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organization:update",
        session: ctx.session,
      });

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
          throw new LangfuseNotFoundError(
            "Project not found in this organization",
          );
        }
      }

      const existing = await ctx.prisma.ingestionLimit.findFirst({
        where: {
          orgId: input.orgId,
          projectId: input.projectId,
          interval: input.interval,
        },
      });

      if (input.projectId && existing && !existing.enforcedByOrg) {
        throw new LangfuseConflictError(
          `This project already has a ${input.interval.toLowerCase()} limit of ${existing.limitValue.toLocaleString("en-US")} units, set in its project settings. Change it there instead.`,
        );
      }

      const saved = existing
        ? await ctx.prisma.ingestionLimit.update({
            where: { id: existing.id },
            data: {
              limitValue: BigInt(input.limitValue),
              enforcedByOrg: input.projectId !== null,
            },
          })
        : await ctx.prisma.ingestionLimit.create({
            data: {
              orgId: input.orgId,
              projectId: input.projectId,
              interval: input.interval,
              limitValue: BigInt(input.limitValue),
              enforcedByOrg: input.projectId !== null,
            },
          });

      await invalidateCachedLimits(ctx.prisma, input.orgId);

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        projectId: input.projectId ?? undefined,
        resourceType: "ingestionLimit",
        resourceId: saved.id,
        action: existing ? "update" : "create",
        before: existing
          ? { ...existing, limitValue: Number(existing.limitValue) }
          : undefined,
        after: { ...saved, limitValue: Number(saved.limitValue) },
      });

      return toActiveLimit(saved);
    }),

  deleteOrgLimit: organizationLimitsProcedure
    .input(
      z.object({
        orgId: z.string(),
        limitId: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organization:update",
        session: ctx.session,
      });

      const existing = await ctx.prisma.ingestionLimit.findFirst({
        where: { id: input.limitId, orgId: input.orgId },
      });
      if (!existing) {
        throw new LangfuseNotFoundError("Ingestion limit not found");
      }

      if (existing.projectId && !existing.enforcedByOrg) {
        throw new LangfuseConflictError(
          "This limit was set in project settings and can only be removed there.",
        );
      }

      await ctx.prisma.ingestionLimit.delete({ where: { id: existing.id } });

      await invalidateCachedLimits(ctx.prisma, input.orgId);

      await auditLog({
        session: ctx.session,
        orgId: input.orgId,
        projectId: existing.projectId ?? undefined,
        resourceType: "ingestionLimit",
        resourceId: existing.id,
        action: "delete",
        before: { ...existing, limitValue: Number(existing.limitValue) },
      });

      return { deleted: true };
    }),

  listByProject: projectLimitsProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "project:read",
        session: ctx.session,
      });

      const orgId = ctx.session.orgId;
      const limits = await ctx.prisma.ingestionLimit.findMany({
        where: {
          orgId,
          OR: [{ projectId: null }, { projectId: input.projectId }],
        },
        orderBy: [{ projectId: "asc" }, { interval: "asc" }],
      });

      const enriched = await enrichWithUsage(limits);
      const canManageOrgLimits = hasOrganizationAccess({
        session: ctx.session,
        organizationId: orgId,
        scope: "organization:update",
      });

      return {
        orgId,
        orgLimits: enriched.filter((l) => l.projectId === null),
        projectLimits: enriched.filter((l) => l.projectId === input.projectId),
        canManageOrgLimits,
      };
    }),

  /** The limit that currently blocks ingestion into a project, if any. */
  blockingLimit: projectLimitsProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "project:read",
        session: ctx.session,
      });

      const orgId = ctx.session.orgId;
      const limits = await ctx.prisma.ingestionLimit.findMany({
        where: {
          orgId,
          OR: [{ projectId: null }, { projectId: input.projectId }],
        },
      });
      const check = await checkIngestionLimits(limits.map(toActiveLimit));
      if (check.allowed) return null;

      const limit = check.breachedLimit;
      const isManagedByOrg = limit.projectId === null || limit.enforcedByOrg;
      const canManage = isManagedByOrg
        ? hasOrganizationAccess({
            session: ctx.session,
            organizationId: orgId,
            scope: "organization:update",
          })
        : hasProjectAccess({
            session: ctx.session,
            projectId: input.projectId,
            scope: "project:update",
          });

      return {
        scope: limit.projectId
          ? ("project" as const)
          : ("organization" as const),
        interval: limit.interval,
        limitValue: limit.limitValue,
        resetsAtIso: check.resetsAtIso,
        managedBy: isManagedByOrg
          ? ("organization" as const)
          : ("project" as const),
        canManage,
        orgId,
      };
    }),

  upsertProjectLimit: projectLimitsProcedure
    .input(
      z.object({
        projectId: z.string(),
        interval: IngestionLimitIntervalSchema,
        limitValue: LimitValueSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "project:update",
        session: ctx.session,
      });

      const orgId = ctx.session.orgId;
      const existing = await ctx.prisma.ingestionLimit.findFirst({
        where: {
          orgId,
          projectId: input.projectId,
          interval: input.interval,
        },
      });

      if (existing?.enforcedByOrg) {
        throw new ForbiddenError(
          "This limit was set in organization settings and can only be changed there.",
        );
      }

      const saved = existing
        ? await ctx.prisma.ingestionLimit.update({
            where: { id: existing.id },
            data: { limitValue: BigInt(input.limitValue) },
          })
        : await ctx.prisma.ingestionLimit.create({
            data: {
              orgId,
              projectId: input.projectId,
              interval: input.interval,
              limitValue: BigInt(input.limitValue),
              enforcedByOrg: false,
            },
          });

      await invalidateCachedLimits(ctx.prisma, orgId);

      await auditLog({
        session: ctx.session,
        orgId,
        projectId: input.projectId,
        resourceType: "ingestionLimit",
        resourceId: saved.id,
        action: existing ? "update" : "create",
        before: existing
          ? { ...existing, limitValue: Number(existing.limitValue) }
          : undefined,
        after: { ...saved, limitValue: Number(saved.limitValue) },
      });

      return toActiveLimit(saved);
    }),

  deleteProjectLimit: projectLimitsProcedure
    .input(
      z.object({
        projectId: z.string(),
        limitId: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "project:update",
        session: ctx.session,
      });

      const orgId = ctx.session.orgId;
      const existing = await ctx.prisma.ingestionLimit.findFirst({
        where: {
          id: input.limitId,
          orgId,
          projectId: input.projectId,
        },
      });
      if (!existing) {
        throw new LangfuseNotFoundError("Ingestion limit not found");
      }

      if (existing.enforcedByOrg) {
        throw new ForbiddenError(
          "This limit was set in organization settings and can only be removed there.",
        );
      }

      await ctx.prisma.ingestionLimit.delete({ where: { id: existing.id } });

      await invalidateCachedLimits(ctx.prisma, orgId);

      await auditLog({
        session: ctx.session,
        orgId,
        projectId: input.projectId,
        resourceType: "ingestionLimit",
        resourceId: existing.id,
        action: "delete",
        before: { ...existing, limitValue: Number(existing.limitValue) },
      });

      return { deleted: true };
    }),
});
