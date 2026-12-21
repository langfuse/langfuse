import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { type Prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { GATEWAY_KEY_ROLES } from "@/src/features/ai-gateway/fns/separateGatewayApiKeys";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess, hasAccess } from "@/src/features/rbac/utils/checkAccess";

// Gateway traffic from keys without a bound user reports the key name as its user ID.
const gatewayKeyNameRequired = "Gateway keys need a name";
const userKeyOwnerOnly = "Only the key's owner can rename a user API key";

/** deleteApiKey deletes one api key the caller may delete and audits it as the caller */
export async function deleteApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: DeleteApiKeyInput;
}) {
  const [deleted] = await deleteApiKeys({ ctx, input: byId(input) });
  if (!deleted) throw new LangfuseNotFoundError();
}

/** deleteApiKeys deletes the api keys the input selects that the caller may delete, and audits each delete as the caller */
export async function deleteApiKeys({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: apiKeyRepository.FindApiKeysParams;
}) {
  return withTransaction(ctx, async (txCtx, tx) => {
    const apiKeys = await apiKeyRepository.findApiKeys(tx, input);
    for (const apiKey of apiKeys) assertCanDeleteApiKey(txCtx, apiKey);
    await apiKeyRepository.deleteApiKeys(tx, apiKeys);
    for (const apiKey of apiKeys) {
      const orgId = owningOrgId(apiKey);
      if (!orgId) {
        logger.error("Deleted an api key without an owner, skipping audit", {
          apiKeyId: apiKey.id,
          publicKey: apiKey.publicKey,
        });
        continue;
      }
      await auditLog({
        ctx: txCtx,
        input: {
          resourceType: "apiKey",
          resourceId: apiKey.id,
          action: "delete",
          before: apiKey,
          after: deletionReason(input),
          orgId,
          projectId: apiKey.projectId ?? undefined,
        },
      });
    }
    return apiKeys;
  });
}

/** assertCanDeleteApiKey throws a 401 or 403 unless the caller may delete the api key */
function assertCanDeleteApiKey(ctx: ServerContext, apiKey: FoundApiKey) {
  const { scope, orgId, projectId, userId } = apiKey;
  switch (scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: projectId ?? "",
      });
    case "USER":
      if (userId === principalUserId(ctx.principal)) return;
      if (
        hasAccess({
          ctx,
          action: "organization:CRUD_apiKeys",
          orgId: orgId ?? "",
        })
      ) {
        return;
      }
      return assertAccess({
        ctx,
        action: "organizationMembers:CUD",
        orgId: orgId ?? "",
      });
    case "ORGANIZATION":
      // gateway service-account keys stay revocable by gateway managers
      if (
        apiKey.gatewayAssociation &&
        hasAccess({ ctx, action: "gateway:manage", orgId: orgId ?? "" })
      ) {
        return;
      }
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: orgId ?? "",
      });
  }
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** byId selects the api key input names in its project, or in its organization or one of the organization's projects */
function byId(input: DeleteApiKeyInput): apiKeyRepository.FindApiKeysParams {
  if ("projectId" in input) {
    return { id: input.id, isInAppAgentKey: false, projectId: input.projectId };
  }
  return { id: input.id, isInAppAgentKey: false, inOrg: input.orgId };
}

/** owningOrgId is the organization of an org or user key, or of a project key's project */
function owningOrgId(apiKey: FoundApiKey) {
  switch (apiKey.scope) {
    case "PROJECT":
      return apiKey.project?.orgId;
    case "USER":
    case "ORGANIZATION":
      return apiKey.orgId;
  }
}

/** deletionReason is what deleting a user's keys records on each of them */
function deletionReason(params: apiKeyRepository.FindApiKeysParams) {
  if (!("userId" in params)) return undefined;
  return { reason: "user_unbound", userId: params.userId };
}

/** updateApiKey renames one api key the caller may rename and audits it as the caller */
export async function updateApiKey({
  ctx,
  input: { orgId, id, name },
}: {
  ctx: ServerContext;
  input: UpdateApiKeyInput;
}) {
  const apiKey = await withTransaction(ctx, async (txCtx, tx) => {
    const [apiKey] = await apiKeyRepository.findApiKeys(tx, {
      id,
      isInAppAgentKey: false,
      inOrg: orgId,
    });
    if (!apiKey || !isMember(txCtx.principal, orgId)) {
      throw new LangfuseNotFoundError();
    }
    assertCanUpdateApiKey(txCtx, apiKey, orgId);
    if (await isGatewayKey(tx, apiKey)) assertGatewayKeyName(name);
    await tx.apiKey.update({ where: { id }, data: { note: name } });
    await auditLog({
      ctx: txCtx,
      input: {
        resourceType: "apiKey",
        resourceId: id,
        action: "update",
        before: { note: apiKey.note },
        after: { note: name },
        orgId,
        projectId: apiKey.projectId ?? undefined,
      },
    });
    return apiKey;
  });
  await invalidateGatewayResolveCache(apiKey);
  return { id, name };
}

/** isMember reports whether the principal belongs to the org; admins belong to every org */
function isMember(principal: Principal, orgId: string): boolean {
  if (principal.kind === "admin") return true;
  return principal.organizations.some((org) => org.orgId === orgId);
}

/** assertCanUpdateApiKey throws a 401 or 403 unless the caller may rename the api key */
function assertCanUpdateApiKey(
  ctx: ServerContext,
  { scope, projectId, userId }: FoundApiKey,
  orgId: string,
): void {
  switch (scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: projectId ?? "",
      });
    case "USER":
      if (userId === principalUserId(ctx.principal)) return;
      throw new ForbiddenError(userKeyOwnerOnly);
    case "ORGANIZATION":
      return assertAccess({ ctx, action: "organization:CRUD_apiKeys", orgId });
  }
}

/** isGatewayKey reports whether the api key is associated with the gateway or holds a gateway role */
async function isGatewayKey(
  tx: Prisma.TransactionClient,
  apiKey: FoundApiKey,
): Promise<boolean> {
  if (apiKey.gatewayAssociation) return true;
  const gatewayRole = await tx.roleAssignment.findFirst({
    where: { apiKeyId: apiKey.id, systemRole: { in: GATEWAY_KEY_ROLES } },
    select: { id: true },
  });
  return gatewayRole !== null;
}

/** assertGatewayKeyName throws a 400 for a blank gateway key name */
function assertGatewayKeyName(name: string): void {
  if (name.trim().length > 0) return;
  throw new InvalidRequestError(gatewayKeyNameRequired);
}

/** invalidateGatewayResolveCache drops gateway contexts that snapshot the api key's name */
async function invalidateGatewayResolveCache({
  fastHashedSecretKey,
}: FoundApiKey): Promise<void> {
  if (!fastHashedSecretKey) return;
  await invalidateGatewayResolveCacheForApiKey(fastHashedSecretKey);
}

/** DeleteApiKeyInput names one api key and the project or organization it must belong to */
export type DeleteApiKeyInput = { id: string } & (
  | { orgId: string }
  | { projectId: string }
);

/** UpdateApiKeyInput names one api key in the organization and its new name */
export type UpdateApiKeyInput = { orgId: string; id: string; name: string };

/** FoundApiKey is an api key as the repository finds it */
type FoundApiKey = Awaited<
  ReturnType<typeof apiKeyRepository.findApiKeys>
>[number];
