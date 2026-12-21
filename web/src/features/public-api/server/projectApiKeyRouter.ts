import { auditLog } from "@/src/features/audit-logs/auditLog";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import * as z from "zod";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import { LangfuseNotFoundError, StringNoHTML } from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { apiKeyCreationRoleSchema } from "@/src/features/public-api/server/apiKeyCreationRoleSchema";
import {
  deleteApiKeys,
  setApiKeysDisabled,
} from "@/src/features/apiKey/apiKeyService";
import { withPrisma } from "@/src/features/context/withPrisma";

export const projectApiKeysRouter = createTRPCRouter({
  byProjectId: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "apiKeys:read",
      });

      const apiKeys = await ctx.prisma.apiKey.findMany({
        where: {
          projectId: input.projectId,
          scope: "PROJECT",
          isInAppAgentKey: false,
        },
        select: {
          id: true,
          createdAt: true,
          expiresAt: true,
          disabledAt: true,
          lastUsedAt: true,
          note: true,
          publicKey: true,
          displaySecretKey: true,
          createdByUser: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
          createdByApiKey: {
            select: {
              id: true,
              publicKey: true,
            },
          },
          roleAssignments: {
            select: { systemRole: true },
            orderBy: { createdAt: "asc" },
            take: 1,
          },
        },
        orderBy: {
          createdAt: "asc",
        },
      });

      return apiKeys.map(({ roleAssignments, ...apiKey }) => ({
        ...apiKey,
        role: roleAssignments.at(0)?.systemRole ?? null,
      }));
    }),
  create: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        name: StringNoHTML.optional(),
        role: apiKeyCreationRoleSchema("project"),
        expiresAt: z
          .date()
          .nullish()
          .refine((date) => date == null || date.getTime() > Date.now(), {
            message: "Expiration date must be in the future",
          }),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "apiKeys:CUD",
      });

      const apiKeyMeta = await createApiKey(ctx.prisma, {
        tenant: OrganizationId(ctx.session.orgId),
        scope: ProjectId(input.projectId),
        role: SystemRoleId(input.role),
        createdBy: UserId(ctx.session.user.id),
        name: input.name,
        expiresAt: input.expiresAt,
      });

      await auditLog({
        session: ctx.session,
        resourceType: "apiKey",
        resourceId: apiKeyMeta.id,
        action: "create",
        after: { role: input.role, expiresAt: input.expiresAt ?? null },
      });

      return apiKeyMeta;
    }),
  updateName: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        keyId: z.string(),
        name: StringNoHTML,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "apiKeys:CUD",
      });

      const apiKey = await ctx.prisma.apiKey.findFirst({
        where: {
          id: input.keyId,
          projectId: input.projectId,
          isInAppAgentKey: false,
        },
      });

      if (!apiKey) {
        throw new LangfuseNotFoundError("API key not found");
      }

      await auditLog({
        session: ctx.session,
        resourceType: "apiKey",
        resourceId: input.keyId,
        action: "update",
      });

      await ctx.prisma.apiKey.update({
        where: {
          id: input.keyId,
          projectId: input.projectId,
          isInAppAgentKey: false,
        },
        data: {
          note: input.name,
        },
      });

      // do not return the api key
      return;
    }),
  delete: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        id: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "apiKeys:CUD",
      });
      const [deleted] = await deleteApiKeys(
        withPrisma(ctx.session, ctx.prisma),
        {
          id: input.id,
          isInAppAgentKey: false,
          projectId: input.projectId,
        },
      );

      if (!deleted) {
        throw new LangfuseNotFoundError("API key not found");
      }

      return true;
    }),
  setDisabled: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        id: z.string(),
        disabled: z.boolean(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "apiKeys:CUD",
      });

      const [updated] = await setApiKeysDisabled(
        withPrisma(ctx.session, ctx.prisma),
        {
          id: input.id,
          projectId: input.projectId,
          isInAppAgentKey: false,
          disabled: input.disabled,
        },
      );

      if (!updated) {
        throw new LangfuseNotFoundError("API key not found");
      }

      return true;
    }),
});
