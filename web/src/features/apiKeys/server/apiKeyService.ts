import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { type ApiKeyScope, type Prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { GATEWAY_KEY_ROLES } from "@/src/features/ai-gateway/fns/separateGatewayApiKeys";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess } from "@/src/features/rbac/utils/checkAccess";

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
  return withTransaction(ctx, async (txCtx, tx) => {
    const apiKey = await tx.apiKey.findFirst({
      where: { id: input.id, isInAppAgentKey: false, ...belongsTo(input) },
      select: {
        id: true,
        scope: true,
        orgId: true,
        projectId: true,
        userId: true,
      },
    });
    if (!apiKey) throw new LangfuseNotFoundError("API key not found");
    assertCanDeleteApiKey(txCtx, apiKey);
    const [deleted] = await deleteApiKeys({ ctx: txCtx, input: byId(apiKey) });
    if (!deleted) throw new LangfuseNotFoundError("API key not found");
    return deleted;
  });
}

/** deleteApiKeys deletes the api keys and audits each delete as the caller */
export async function deleteApiKeys({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: apiKeyRepository.DeleteApiKeysParams;
}) {
  return withTransaction(ctx, async (txCtx, tx) => {
    const apiKeys = await apiKeyRepository.deleteApiKeys(tx, input);
    for (const apiKey of apiKeys) {
      const orgId = apiKey.orgId ?? apiKey.project?.orgId;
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

/** deletionReason is what deleting a user's keys records on each of them */
function deletionReason(params: apiKeyRepository.DeleteApiKeysParams) {
  if (!("userId" in params)) return undefined;
  return { reason: "user_unbound", userId: params.userId };
}

/** belongsTo filters api keys to the project or organization input names */
function belongsTo(input: DeleteApiKeyInput): Prisma.ApiKeyWhereInput {
  if ("projectId" in input) return { projectId: input.projectId };
  return { OR: [{ orgId: input.orgId }, { project: { orgId: input.orgId } }] };
}

/** assertCanDeleteApiKey throws a 401 or 403 unless the caller may delete the api key */
function assertCanDeleteApiKey(ctx: ServerContext, apiKey: ApiKeyRow) {
  const { scope, orgId, projectId, userId } = apiKey;
  if (projectId) {
    return assertAccess({ ctx, action: "apiKeys:CUD", projectId });
  }
  if (scope === "USER" && userId === principalUserId(ctx.principal)) return;
  assertAccess({
    ctx,
    action: "organization:CRUD_apiKeys",
    orgId: orgId ?? "",
  });
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** byId selects the api key by id in the project or organization it belongs to */
function byId({
  id,
  orgId,
  projectId,
}: ApiKeyRow): apiKeyRepository.DeleteApiKeysParams {
  if (projectId) return { id, isInAppAgentKey: false, projectId };
  return { id, isInAppAgentKey: false, orgId: orgId ?? "" };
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
    const apiKey = await findUpdatableApiKey(tx, orgId, id);
    if (!apiKey || !isMember(txCtx.principal, orgId)) {
      throw new LangfuseNotFoundError("API key not found");
    }
    assertCanUpdateApiKey(txCtx, apiKey, orgId);
    assertValidName(apiKey, name);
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

/** findUpdatableApiKey loads a non-agent api key owned by the organization or one of its projects */
async function findUpdatableApiKey(
  tx: Prisma.TransactionClient,
  orgId: string,
  id: string,
) {
  return tx.apiKey.findFirst({
    where: {
      id,
      isInAppAgentKey: false,
      OR: [{ orgId }, { project: { orgId } }],
    },
    select: {
      scope: true,
      note: true,
      projectId: true,
      userId: true,
      fastHashedSecretKey: true,
      gatewayAssociation: { select: { apiKeyId: true } },
      roleAssignments: {
        where: { systemRole: { in: GATEWAY_KEY_ROLES } },
        select: { id: true },
      },
    },
  });
}

/** isMember reports whether the principal belongs to the org; admins belong to every org */
function isMember(principal: Principal, orgId: string): boolean {
  if (principal.kind === "admin") return true;
  return principal.organizations.some((org) => org.orgId === orgId);
}

/** assertCanUpdateApiKey throws a 401 or 403 unless the caller may rename the api key */
function assertCanUpdateApiKey(
  ctx: ServerContext,
  { scope, projectId, userId }: UpdatableApiKey,
  orgId: string,
): void {
  if (projectId) {
    return assertAccess({ ctx, action: "apiKeys:CUD", projectId });
  }
  if (scope === "USER") {
    if (userId === principalUserId(ctx.principal)) return;
    throw new ForbiddenError(userKeyOwnerOnly);
  }
  assertAccess({ ctx, action: "organization:CRUD_apiKeys", orgId });
}

/** assertValidName throws a 400 for a blank name on a gateway key */
function assertValidName(apiKey: UpdatableApiKey, name: string): void {
  if (!isGatewayKey(apiKey) || name.trim().length > 0) return;
  throw new InvalidRequestError(gatewayKeyNameRequired);
}

/** isGatewayKey reports whether the api key is associated with the gateway or holds a gateway role */
function isGatewayKey(apiKey: UpdatableApiKey): boolean {
  return (
    apiKey.gatewayAssociation !== null || apiKey.roleAssignments.length > 0
  );
}

/** invalidateGatewayResolveCache drops gateway contexts that snapshot the api key's name */
async function invalidateGatewayResolveCache({
  fastHashedSecretKey,
}: UpdatableApiKey): Promise<void> {
  if (!fastHashedSecretKey) return;
  await invalidateGatewayResolveCacheForApiKey(fastHashedSecretKey);
}

/** DeleteApiKeyInput names one api key and the project or organization it must belong to */
export type DeleteApiKeyInput = { id: string } & (
  | { orgId: string }
  | { projectId: string }
);

/** ApiKeyRow is the api key fields a delete is authorized on */
type ApiKeyRow = {
  id: string;
  scope: ApiKeyScope;
  orgId: string | null;
  projectId: string | null;
  userId: string | null;
};

/** UpdateApiKeyInput names one api key in the organization and its new name */
export type UpdateApiKeyInput = { orgId: string; id: string; name: string };

/** UpdatableApiKey is the api key fields a rename is authorized and validated on */
type UpdatableApiKey = NonNullable<
  Awaited<ReturnType<typeof findUpdatableApiKey>>
>;
