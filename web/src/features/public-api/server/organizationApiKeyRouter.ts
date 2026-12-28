import { auditLog } from "@/src/features/audit-logs/auditLog";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import { LangfuseNotFoundError } from "@langfuse/shared";
import { orgBoundApiKeyScopes } from "@langfuse/shared/src/server/auth/apiKeys";
import { apiKeyCreationRoleSchema } from "@/src/features/public-api/server/apiKeyCreationRoleSchema";
import { createApiKey } from "@/src/features/apiKeys/server/createApiKey";
import { deleteApiKeys } from "@/src/features/apiKeys/server/fns/deleteApiKeys";
import { withPrisma } from "@/src/features/context/withPrisma";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  GATEWAY_KEY_ROLES,
  GATEWAY_ROLE,
} from "@/src/features/ai-gateway/constants/gatewayApiKeySeparation";
import { listApiKeys } from "@/src/features/apiKeys/server/listApiKeys";
import { toLegacyApiKeyRow } from "@/src/features/public-api/server/toLegacyApiKeyRow";

// Gateway traffic from keys without a bound user reports the key name as its user ID.
const GATEWAY_KEY_NAME_REQUIRED = "Gateway keys need a name";

export const organizationApiKeysRouter = createTRPCRouter({
  byOrganizationId: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        includeGatewayKeys: z.boolean().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:CRUD_apiKeys",
      });

      const { apiKeys } = await listApiKeys({
        ctx,
        input: {
          orgId: input.orgId,
          scopes: orgBoundApiKeyScopes,
          includeGatewayKeys: input.includeGatewayKeys,
          orderBy: { column: "createdAt", order: "ASC" },
        },
      });

      return apiKeys.map(toLegacyApiKeyRow);
    }),
  create: protectedOrganizationProcedure
    .input(
      z
        .object({
          orgId: z.string(),
          name: z.string().optional(),
          role: apiKeyCreationRoleSchema("organization"),
          expiresAt: z
            .date()
            .nullish()
            .refine((date) => date == null || date.getTime() > Date.now(), {
              message: "Expiration date must be in the future",
            }),
        })
        .refine((input) => input.role !== GATEWAY_ROLE || hasName(input.name), {
          message: GATEWAY_KEY_NAME_REQUIRED,
          path: ["name"],
        }),
    )
    .mutation(({ input, ctx }) =>
      createApiKey({ ctx, input: { ...input, scope: "ORGANIZATION" } }),
    ),
  updateName: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        keyId: z.string(),
        name: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:CRUD_apiKeys",
      });

      const apiKey = await ctx.prisma.apiKey.findFirst({
        where: {
          id: input.keyId,
          orgId: input.orgId,
          isInAppAgentKey: false,
        },
        include: {
          roleAssignments: {
            where: { systemRole: { in: GATEWAY_KEY_ROLES } },
            select: { id: true },
          },
        },
      });

      if (!apiKey) {
        throw new LangfuseNotFoundError("API key not found");
      }

      if (apiKey.roleAssignments.length > 0 && !hasName(input.name)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: GATEWAY_KEY_NAME_REQUIRED,
        });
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
          orgId: input.orgId,
          isInAppAgentKey: false,
        },
        data: {
          note: input.name,
        },
      });
      // Gateway resolve contexts snapshot the key's name onto generations.
      if (apiKey.fastHashedSecretKey) {
        await invalidateGatewayResolveCacheForApiKey(
          apiKey.fastHashedSecretKey,
        );
      }

      // do not return the api key
      return;
    }),
  delete: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        id: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:CRUD_apiKeys",
      });
      const [deleted] = await deleteApiKeys({
        ctx: withPrisma(ctx.session, ctx.prisma),
        input: {
          id: input.id,
          isInAppAgentKey: false,
          orgId: input.orgId,
        },
      });

      if (!deleted) {
        throw new LangfuseNotFoundError("API key not found");
      }

      return true;
    }),
});

function hasName(name: string | null | undefined) {
  return (name?.trim().length ?? 0) > 0;
}
