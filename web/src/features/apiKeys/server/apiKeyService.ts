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
  await withTransaction(ctx, async (txCtx, tx) => {
    const [apiKey] = await apiKeyRepository.findApiKeys(tx, {
      id: input.id,
      isInAppAgentKey: false,
    });
    if (!apiKey || !belongsTo(apiKey, input)) throw new LangfuseNotFoundError();
    const [deleted] = await deleteApiKeys({
      ctx: txCtx,
      input: scopedById(apiKey),
    });
    if (!deleted) throw new LangfuseNotFoundError();
  });
}

/** deleteApiKeys deletes the api keys of one scope the input selects once the caller may delete them, and audits each delete as the caller */
export async function deleteApiKeys({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: DeleteApiKeysInput;
}) {
  assertCanDeleteApiKeys(ctx, input);
  return withTransaction(ctx, async (txCtx, tx) => {
    const apiKeys = await apiKeyRepository.findAndDeleteApiKeys(
      tx,
      toFindParams(input),
    );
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

/** assertCanDeleteApiKeys throws a 401 or 403 unless the caller may delete the keys the input selects */
function assertCanDeleteApiKeys(ctx: ServerContext, input: DeleteApiKeysInput) {
  switch (input.scope) {
    case "PROJECT":
      for (const projectId of projectIdsOf(input)) {
        assertAccess({ ctx, action: "apiKeys:CUD", projectId });
      }
      return;
    case "USER":
      if (input.userId === principalUserId(ctx.principal)) return;
      if (
        hasAccess({
          ctx,
          action: "organizationMembers:CUD",
          orgId: input.orgId ?? "",
        })
      ) {
        return;
      }
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId ?? "",
      });
    case "ORGANIZATION":
      // gateway service-account keys stay revocable by gateway managers
      if (
        input.isGatewayKey &&
        hasAccess({ ctx, action: "gateway:manage", orgId: input.orgId })
      ) {
        return;
      }
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
  }
}

/** projectIdsOf lists the projects a project-scoped input selects keys of */
function projectIdsOf(input: DeleteProjectApiKeysInput) {
  if ("projectIds" in input) return input.projectIds;
  return [input.projectId];
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** toFindParams selects the keys the input names, restricted to its scope */
function toFindParams(
  input: DeleteApiKeysInput,
): apiKeyRepository.FindApiKeysParams {
  switch (input.scope) {
    case "PROJECT":
      return { ...projectSelection(input), scope: "PROJECT" };
    case "USER":
      return {
        userId: input.userId,
        orgId: input.orgId,
        id: input.id,
        scope: "USER",
      };
    case "ORGANIZATION":
      return {
        id: input.id,
        isInAppAgentKey: false,
        orgId: input.orgId,
        isGatewayKey: input.isGatewayKey,
        scope: "ORGANIZATION",
      };
  }
}

/** projectSelection selects one key of a project, or every key of one or several projects */
function projectSelection(input: DeleteProjectApiKeysInput) {
  if ("projectIds" in input) return { projectIds: input.projectIds };
  if (input.id === undefined) return { projectId: input.projectId };
  return { id: input.id, isInAppAgentKey: false, projectId: input.projectId };
}

/** belongsTo tells whether the api key belongs to the project or organization the input names */
function belongsTo(apiKey: FoundApiKey, input: DeleteApiKeyInput) {
  if ("projectId" in input) return apiKey.projectId === input.projectId;
  return owningOrgId(apiKey) === input.orgId;
}

/** scopedById selects exactly the found api key under its own scope */
function scopedById(apiKey: FoundApiKey): DeleteApiKeysInput {
  switch (apiKey.scope) {
    case "PROJECT":
      return {
        scope: "PROJECT",
        projectId: apiKey.projectId ?? "",
        id: apiKey.id,
      };
    case "USER":
      return {
        scope: "USER",
        userId: apiKey.userId ?? "",
        orgId: apiKey.orgId ?? undefined,
        id: apiKey.id,
      };
    case "ORGANIZATION":
      return {
        scope: "ORGANIZATION",
        orgId: apiKey.orgId ?? "",
        id: apiKey.id,
      };
  }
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

/** deletionReason is what unbinding a user records on each of their deleted keys */
function deletionReason(input: DeleteApiKeysInput) {
  if (input.scope !== "USER" || input.id !== undefined) return undefined;
  return { reason: "user_unbound", userId: input.userId };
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
    });
    if (
      !apiKey ||
      owningOrgId(apiKey) !== orgId ||
      !isMember(txCtx.principal, orgId)
    ) {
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

/** DeleteApiKeysInput selects keys of one scope: one key, a project's or several projects' keys, or a user's keys */
export type DeleteApiKeysInput =
  | DeleteProjectApiKeysInput
  | { scope: "ORGANIZATION"; orgId: string; id: string; isGatewayKey?: boolean }
  | { scope: "USER"; userId: string; orgId?: string; id?: string };

/** DeleteProjectApiKeysInput selects one key of a project, or every key of one or several projects */
type DeleteProjectApiKeysInput =
  | { scope: "PROJECT"; projectId: string; id?: string }
  | { scope: "PROJECT"; projectIds: string[] };

/** FoundApiKey is an api key as the repository finds it */
type FoundApiKey = Awaited<
  ReturnType<typeof apiKeyRepository.findApiKeys>
>[number];
