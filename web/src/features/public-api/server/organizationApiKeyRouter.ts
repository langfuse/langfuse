import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import * as z from "zod";
import { LangfuseNotFoundError } from "@langfuse/shared";
import { type PrismaClient } from "@langfuse/shared/src/db";
import { orgBoundApiKeyScopes } from "@langfuse/shared/src/server/auth/apiKeys";
import { apiKeyCreationRoleSchema } from "@/src/features/public-api/server/apiKeyCreationRoleSchema";
import { createApiKey } from "@/src/features/apiKeys/server/createApiKey";
import { deleteApiKey } from "@/src/features/apiKeys/server/deleteApiKey";
import { updateApiKey } from "@/src/features/apiKeys/server/updateApiKey";
import { GATEWAY_ROLE } from "@/src/features/ai-gateway/constants/gatewayApiKeySeparation";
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
      const key = await findOrgBoundApiKey(
        ctx.prisma,
        input.orgId,
        input.keyId,
      );
      await updateApiKey({ ctx, input: { ...key, name: input.name } });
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
      const key = await findOrgBoundApiKey(ctx.prisma, input.orgId, input.id);
      await deleteApiKey({ ctx, input: key });
      return true;
    }),
});

/** findOrgBoundApiKey resolves an organization or user key of the organization into its scope-discriminated claim */
async function findOrgBoundApiKey(
  prisma: PrismaClient,
  orgId: string,
  id: string,
): Promise<OrgBoundApiKeyClaim> {
  const apiKey = await prisma.apiKey.findFirst({
    where: {
      id,
      orgId,
      scope: { in: orgBoundApiKeyScopes },
      isInAppAgentKey: false,
    },
    select: { scope: true, userId: true },
  });
  if (!apiKey) throw new LangfuseNotFoundError("API key not found");
  if (apiKey.scope === "USER" && apiKey.userId) {
    return { scope: "USER", orgId, userId: apiKey.userId, id };
  }
  return { scope: "ORGANIZATION", orgId, id };
}

function hasName(name: string | null | undefined) {
  return (name?.trim().length ?? 0) > 0;
}

type OrgBoundApiKeyClaim =
  | { scope: "ORGANIZATION"; orgId: string; id: string }
  | { scope: "USER"; orgId: string; userId: string; id: string };
