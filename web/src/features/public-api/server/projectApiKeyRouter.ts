import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import * as z from "zod";
import { StringNoHTML } from "@langfuse/shared";
import { apiKeyCreationRoleSchema } from "@/src/features/public-api/server/apiKeyCreationRoleSchema";
import { createApiKey } from "@/src/features/apiKeys/server/createApiKey";
import { deleteApiKey } from "@/src/features/apiKeys/server/deleteApiKey";
import { updateApiKey } from "@/src/features/apiKeys/server/updateApiKey";
import { listApiKeys } from "@/src/features/apiKeys/server/listApiKeys";
import { toLegacyApiKeyRow } from "@/src/features/public-api/server/toLegacyApiKeyRow";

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

      const { apiKeys } = await listApiKeys({
        ctx,
        input: {
          orgId: ctx.session.orgId,
          scopes: ["PROJECT"],
          projectId: input.projectId,
          includeGatewayKeys: true,
          orderBy: { column: "createdAt", order: "ASC" },
        },
      });

      return apiKeys.map(toLegacyApiKeyRow);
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
      return createApiKey({
        ctx,
        input: { ...input, scope: "PROJECT", orgId: ctx.session.orgId },
      });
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
      await updateApiKey({
        ctx,
        input: {
          scope: "PROJECT",
          projectId: input.projectId,
          id: input.keyId,
          name: input.name,
        },
      });
    }),
  delete: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        id: z.string(),
      }),
    )
    .mutation(({ ctx, input }) =>
      deleteApiKey({ ctx, input: { scope: "PROJECT", ...input } }),
    ),
});
