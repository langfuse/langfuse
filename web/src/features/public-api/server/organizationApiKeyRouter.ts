import { auditLog } from "@/src/features/audit-logs/auditLog";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import { LangfuseNotFoundError } from "@langfuse/shared";
import {
  createApiKey,
  orgBoundApiKeyScopes,
} from "@langfuse/shared/src/server/auth/apiKeys";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { apiKeyCreationRoleSchema } from "@/src/features/public-api/server/apiKeyCreationRoleSchema";
import {
  deleteApiKeys,
  setApiKeysDisabled,
} from "@/src/features/apiKey/apiKeyService";
import { withPrisma } from "@/src/features/context/withPrisma";
import { excludeGatewayApiKeys } from "@/src/features/ai-gateway/server/apiKey/excludeGatewayApiKeys";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  GATEWAY_KEY_ROLES,
  GATEWAY_ROLE,
} from "@/src/features/ai-gateway/fns/separateGatewayApiKeys";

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

      const apiKeys = await ctx.prisma.apiKey.findMany({
        where: {
          orgId: input.orgId,
          scope: { in: orgBoundApiKeyScopes },
          isInAppAgentKey: false,
          ...(input.includeGatewayKeys ? {} : excludeGatewayApiKeys),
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
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:CRUD_apiKeys",
      });
      // Issuing organization-scoped keys is a paid feature. Reads and deletes
      // stay ungated so a downgraded organization can still revoke keys that
      // were issued while it was entitled.
      throwIfNoEntitlement({
        entitlement: "admin-api",
        sessionUser: ctx.session.user,
        orgId: input.orgId,
      });

      const apiKeyMeta = await createApiKey(ctx.prisma, {
        tenant: OrganizationId(input.orgId),
        scope: OrganizationId(input.orgId),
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
        after: {
          role: input.role,
          expiresAt: input.expiresAt ?? null,
        },
      });

      return apiKeyMeta;
    }),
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
      const [deleted] = await deleteApiKeys(
        withPrisma(ctx.session, ctx.prisma),
        {
          id: input.id,
          isInAppAgentKey: false,
          orgId: input.orgId,
        },
      );

      if (!deleted) {
        throw new LangfuseNotFoundError("API key not found");
      }

      return true;
    }),
  setDisabled: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        id: z.string(),
        disabled: z.boolean(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organization:CRUD_apiKeys",
      });

      const [updated] = await setApiKeysDisabled(
        withPrisma(ctx.session, ctx.prisma),
        {
          id: input.id,
          orgId: input.orgId,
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

function hasName(name: string | null | undefined) {
  return (name?.trim().length ?? 0) > 0;
}
