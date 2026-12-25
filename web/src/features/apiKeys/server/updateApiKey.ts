import * as z from "zod";

import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
  StringNoHTML,
} from "@langfuse/shared";
import { type Prisma } from "@langfuse/shared/src/db";

import { GATEWAY_KEY_ROLES } from "@/src/features/ai-gateway/constants/gatewayApiKeySeparation";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess } from "@/src/features/rbac/utils/checkAccess";

const gatewayKeyNameRequired = "Gateway keys need a name";
const userKeyOwnerOnly = "Only the key's owner can rename a user API key";

/** UpdateApiKeySchema names one api key by id, the project, organization, or user it belongs to, and its new name */
export const UpdateApiKeySchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("PROJECT"),
    projectId: z.string(),
    id: z.string(),
    name: StringNoHTML,
  }),
  z.object({
    scope: z.literal("ORGANIZATION"),
    orgId: z.string(),
    id: z.string(),
    name: StringNoHTML,
  }),
  z.object({
    scope: z.literal("USER"),
    orgId: z.string(),
    userId: z.string(),
    id: z.string(),
    name: StringNoHTML,
  }),
]);

/** updateApiKey renames one api key of the project, organization, or user it claims, once the caller may, and audits it as the caller */
export async function updateApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: UpdateApiKeyInput;
}) {
  if (!isInTenant(ctx.principal, input)) throw new LangfuseNotFoundError();
  assertCanUpdateApiKey(ctx, input);
  const apiKey = await withTransaction(ctx, async (txCtx, tx) => {
    const apiKey = await findApiKey(tx, input);
    if (!apiKey) throw new LangfuseNotFoundError();
    if (isGatewayKey(apiKey)) assertGatewayKeyName(input.name);
    await tx.apiKey.update({
      where: { id: input.id },
      data: { note: input.name },
    });
    await auditLog({
      ctx: txCtx,
      input: {
        resourceType: "apiKey",
        resourceId: input.id,
        action: "update",
        before: { note: apiKey.note },
        after: { note: input.name },
        orgId: apiKey.orgId ?? apiKey.project?.orgId ?? "",
        projectId: apiKey.projectId ?? undefined,
      },
    });
    return apiKey;
  });
  await invalidateGatewayResolveCache(apiKey);
  return { id: input.id, name: input.name };
}

/** isInTenant reports whether the claimed project or organization belongs to the caller; admins reach every tenant */
function isInTenant(principal: Principal, input: UpdateApiKeyInput): boolean {
  if (principal.kind === "admin") return true;
  if (input.scope === "PROJECT") {
    return principal.organizations.some((org) =>
      org.projectIds.includes(input.projectId),
    );
  }
  return principal.organizations.some((org) => org.orgId === input.orgId);
}

/** assertCanUpdateApiKey throws a 401 or 403 unless the caller may rename keys of the claimed project, organization, or user */
function assertCanUpdateApiKey(ctx: ServerContext, input: UpdateApiKeyInput) {
  switch (input.scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: input.projectId,
      });
    case "ORGANIZATION":
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
    case "USER":
      if (input.userId === principalUserId(ctx.principal)) return;
      throw new ForbiddenError(userKeyOwnerOnly);
  }
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** findApiKey loads the non-agent api key that matches every claim of the input */
async function findApiKey(
  tx: Prisma.TransactionClient,
  input: UpdateApiKeyInput,
) {
  return tx.apiKey.findFirst({
    where: toWhere(input),
    select: {
      note: true,
      orgId: true,
      projectId: true,
      fastHashedSecretKey: true,
      project: { select: { orgId: true } },
      gatewayAssociation: { select: { apiKeyId: true } },
      roleAssignments: {
        where: { systemRole: { in: GATEWAY_KEY_ROLES } },
        select: { id: true },
      },
    },
  });
}

/** toWhere turns every claim the check relied on into a filter, so a false claim matches no key */
function toWhere(input: UpdateApiKeyInput): Prisma.ApiKeyWhereInput {
  const key = { id: input.id, scope: input.scope, isInAppAgentKey: false };
  switch (input.scope) {
    case "PROJECT":
      return { ...key, projectId: input.projectId };
    case "ORGANIZATION":
      return { ...key, orgId: input.orgId };
    case "USER":
      return { ...key, orgId: input.orgId, userId: input.userId };
  }
}

/** isGatewayKey reports whether the api key is associated with the gateway or holds a gateway role */
function isGatewayKey(apiKey: FoundApiKey): boolean {
  return (
    apiKey.gatewayAssociation !== null || apiKey.roleAssignments.length > 0
  );
}

/** assertGatewayKeyName throws a 400 for a blank gateway key name */
function assertGatewayKeyName(name: string) {
  if (name.trim().length > 0) return;
  throw new InvalidRequestError(gatewayKeyNameRequired);
}

/** invalidateGatewayResolveCache drops gateway contexts that snapshot the api key's name */
async function invalidateGatewayResolveCache({
  fastHashedSecretKey,
}: FoundApiKey) {
  if (!fastHashedSecretKey) return;
  await invalidateGatewayResolveCacheForApiKey(fastHashedSecretKey);
}

/** UpdateApiKeyInput names one api key by id, the project, organization, or user it belongs to, and its new name */
export type UpdateApiKeyInput = z.infer<typeof UpdateApiKeySchema>;

/** FoundApiKey is the api key fields a rename reads */
type FoundApiKey = NonNullable<Awaited<ReturnType<typeof findApiKey>>>;
