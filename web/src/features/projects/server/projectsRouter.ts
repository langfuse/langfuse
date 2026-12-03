import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import { ProjectService } from "@/src/features/projects/server/projectService";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import * as z from "zod";
import {
  hasOrganizationAccess,
  throwIfNoOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import { TRPCError } from "@trpc/server";
import { projectNameSchema } from "@/src/features/auth/lib/projectNameSchema";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Prisma, type PrismaClient } from "@langfuse/shared/src/db";
import { type Session } from "next-auth";
import { ApiAuthService } from "@/src/features/public-api/server/apiAuth";
import {
  redis,
  getEnvironmentsForProject,
  invalidateCachedOrgApiKeys,
} from "@langfuse/shared/src/server";
import { StringNoHTMLNonEmpty } from "@langfuse/shared";
import { emitChbProjectEvent } from "@/src/ee/features/billing/server/chb/chbProjectEvents";
import { createDefaultScoreConfigs } from "@/src/features/projects/server/defaultScoreConfigs";

/** updateAuditedProject locks the project, then writes the row and an audit log of the row it replaced. */
async function updateAuditedProject({
  prisma,
  session,
  projectId,
  data,
}: {
  prisma: PrismaClient;
  session: Omit<Session, "user"> & {
    orgId: string;
    projectId?: string;
    user: NonNullable<Session["user"]>;
  };
  projectId: string;
  data: Prisma.ProjectUpdateInput;
}) {
  await prisma.$transaction(async (tx) => {
    // Hold the row until this update commits so the before snapshot is the
    // state this write replaces, not a row a concurrent update already changed.
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} AND org_id = ${session.orgId} FOR UPDATE`;
    const where = { id: projectId, orgId: session.orgId };
    const before = await tx.project.findFirst({ where });
    const after = await tx.project.update({ where, data });
    await auditLog(
      {
        session,
        resourceType: "project",
        resourceId: projectId,
        action: "update",
        before,
        after,
      },
      tx,
    );
  });
}

export const projectsRouter = createTRPCRouter({
  create: protectedOrganizationProcedure
    .input(
      z.object({
        name: StringNoHTMLNonEmpty,
        orgId: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "projects:create",
      });

      const existingProject = await ctx.prisma.project.findFirst({
        where: {
          name: input.name,
          orgId: input.orgId,
          deletedAt: null,
        },
      });

      if (existingProject) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "A project with this name already exists in your organization",
        });
      }

      const project = await ctx.prisma.project.create({
        data: {
          name: input.name,
          orgId: input.orgId,
        },
      });
      await createDefaultScoreConfigs(project.id);
      await auditLog({
        session: ctx.session,
        resourceType: "project",
        resourceId: project.id,
        action: "create",
        after: project,
      });

      // Refresh org-scoped keys' baked projectIds now that a project exists.
      await invalidateCachedOrgApiKeys(input.orgId);

      // Best-effort CHB metering signal; no-op unless the org is CHB-billed
      emitChbProjectEvent({
        type: "LANGFUSE_PROJECT_CREATED",
        orgId: input.orgId,
        projectId: project.id,
      });

      return {
        id: project.id,
        name: project.name,
        role: "OWNER",
      };
    }),

  update: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        newName: projectNameSchema.shape.name,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "project:update",
      });

      // check if the project name is already taken by another project
      const otherProjectWithSameName = await ctx.prisma.project.findFirst({
        where: {
          name: input.newName,
          orgId: ctx.session.orgId,
          deletedAt: null,
          id: {
            not: input.projectId,
          },
        },
      });
      if (otherProjectWithSameName) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "A project with this name already exists in your organization",
        });
      }

      await updateAuditedProject({
        prisma: ctx.prisma,
        session: ctx.session,
        projectId: input.projectId,
        data: { name: input.newName },
      });
      return true;
    }),

  setRetention: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        retention: z.number().int().gte(3).nullable(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "project:update",
      });
      if (input.retention !== null && input.retention > 0) {
        throwIfNoEntitlement({
          entitlement: "data-retention",
          sessionUser: ctx.session.user,
          projectId: input.projectId,
        });
      }

      await updateAuditedProject({
        prisma: ctx.prisma,
        session: ctx.session,
        projectId: input.projectId,
        data: { retentionDays: input.retention },
      });
      return true;
    }),

  deletionProtection: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "project:delete",
      });
      return {
        isGatewayIngestionProject: await new GatewayConfigService(
          ctx.prisma,
        ).isIngestionProject({
          organizationId: ctx.session.orgId,
          projectId: input.projectId,
        }),
      };
    }),

  delete: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "project:delete",
      });
      await new ProjectService(
        ctx.prisma,
        new ApiAuthService(ctx.prisma, redis),
      ).delete({
        organizationId: ctx.session.orgId,
        projectId: input.projectId,
        actor: { session: ctx.session },
        context: ctx.session,
        canManageGateway: hasOrganizationAccess({
          session: ctx.session,
          organizationId: ctx.session.orgId,
          scope: "gateway:manage",
        }),
      });

      return true;
    }),

  transfer: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        targetOrgId: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      // source org
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: ctx.session.orgId,
        scope: "projects:transfer_org",
      });
      // destination org
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.targetOrgId,
        scope: "projects:transfer_org",
      });

      const project = await ctx.prisma.project.findUnique({
        where: {
          id: input.projectId,
          deletedAt: null,
        },
      });
      if (!project) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Project not found",
        });
      }

      await new ProjectService(
        ctx.prisma,
        new ApiAuthService(ctx.prisma, redis),
      ).transfer({
        organizationId: ctx.session.orgId,
        targetOrganizationId: input.targetOrgId,
        projectId: input.projectId,
        actor: { session: ctx.session },
      });
    }),

  environmentFilterOptions: protectedProjectProcedure
    .input(
      z.object({ projectId: z.string(), fromTimestamp: z.date().optional() }),
    )
    .query(async ({ input }) => getEnvironmentsForProject(input)),
});
