import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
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

/** deleteApiKey deletes one api key the caller may delete and audits it as the caller */
export async function deleteApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: DeleteApiKeyInput;
}) {
  const [deleted] = await deleteApiKeys({ ctx, input });
  if (!deleted) throw new LangfuseNotFoundError();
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
    const apiKeys = await apiKeyRepository.deleteApiKeys(
      tx,
      toFindParams(txCtx, input),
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
      if (canDeleteMembersKeys(ctx, input.orgId)) return;
      if (selectsOwnKeys(ctx, input)) return;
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
function projectIdsOf(
  input: Extract<DeleteApiKeysInput, { scope: "PROJECT" }>,
) {
  if ("projectIds" in input) return input.projectIds;
  return [input.projectId];
}

/** canDeleteMembersKeys tells whether the caller may delete any member's user keys in the organization */
function canDeleteMembersKeys(ctx: ServerContext, orgId: string | undefined) {
  return (
    hasAccess({ ctx, action: "organizationMembers:CUD", orgId: orgId ?? "" }) ||
    hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId: orgId ?? "" })
  );
}

/** selectsOwnKeys tells whether a user-scoped input can only select the caller's own keys */
function selectsOwnKeys(
  ctx: ServerContext,
  input: Extract<DeleteApiKeysInput, { scope: "USER" }>,
) {
  const userId = principalUserId(ctx.principal);
  if (userId === undefined) return false;
  // a delete by id is narrowed to the caller's own keys
  return !("userId" in input) || input.userId === userId;
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** toFindParams selects the keys the input names that the caller may delete, restricted to its scope */
function toFindParams(
  ctx: ServerContext,
  input: DeleteApiKeysInput,
): apiKeyRepository.DeleteApiKeysParams {
  switch (input.scope) {
    case "PROJECT":
      return { ...projectSelection(input), scope: "PROJECT" };
    case "USER":
      return { ...userSelection(ctx, input), scope: "USER" };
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
function projectSelection(
  input: Extract<DeleteApiKeysInput, { scope: "PROJECT" }>,
) {
  if ("projectIds" in input) return { projectIds: input.projectIds };
  if (input.id === undefined) return { projectId: input.projectId };
  return { id: input.id, isInAppAgentKey: false, projectId: input.projectId };
}

/** userSelection selects a user's keys, or one user key, narrowed to the caller's own unless they may delete members' keys */
function userSelection(
  ctx: ServerContext,
  input: Extract<DeleteApiKeysInput, { scope: "USER" }>,
) {
  if ("userId" in input) return { userId: input.userId, orgId: input.orgId };
  const { isGatewayKey } = input;
  if (canDeleteMembersKeys(ctx, input.orgId)) {
    return {
      id: input.id,
      isInAppAgentKey: false,
      orgId: input.orgId,
      isGatewayKey,
    };
  }
  return {
    userId: principalUserId(ctx.principal) ?? "",
    orgId: input.orgId,
    id: input.id,
    isGatewayKey,
  };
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
  if (input.scope !== "USER" || !("userId" in input)) return undefined;
  return { reason: "user_unbound", userId: input.userId };
}

/** updateApiKey renames one api key the caller may rename and audits it as the caller */
export async function updateApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: UpdateApiKeyInput;
}) {
  const apiKey = await withTransaction(ctx, async (txCtx, tx) => {
    const apiKey = await findUpdatableApiKey(tx, txCtx.principal, input);
    if (!apiKey || !isInTenant(txCtx.principal, input)) {
      throw new LangfuseNotFoundError();
    }
    assertCanUpdateApiKey(txCtx, input);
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
        orgId: auditedOrgId(apiKey, input),
        projectId: apiKey.projectId ?? undefined,
      },
    });
    return apiKey;
  });
  await invalidateGatewayResolveCache(apiKey);
  return { id: input.id, name: input.name };
}

/** findUpdatableApiKey loads the non-agent api key the input names within its scope; a user key only when it is the caller's */
async function findUpdatableApiKey(
  tx: Prisma.TransactionClient,
  principal: Principal,
  input: UpdateApiKeyInput,
) {
  return tx.apiKey.findFirst({
    where: updatableWhere(principal, input),
    select: {
      note: true,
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

/** updatableWhere selects the non-agent api key the input names within its scope, narrowing user keys to the caller's own */
function updatableWhere(
  principal: Principal,
  input: UpdateApiKeyInput,
): Prisma.ApiKeyWhereInput {
  const key = { id: input.id, isInAppAgentKey: false, scope: input.scope };
  switch (input.scope) {
    case "PROJECT":
      return { ...key, projectId: input.projectId };
    case "ORGANIZATION":
      return { ...key, orgId: input.orgId };
    case "USER":
      return {
        ...key,
        orgId: input.orgId,
        userId: principalUserId(principal) ?? null,
      };
  }
}

/** isInTenant reports whether the input's project or org belongs to the principal; admins reach every tenant */
function isInTenant(principal: Principal, input: UpdateApiKeyInput): boolean {
  if (principal.kind === "admin") return true;
  if (input.scope === "PROJECT") {
    return principal.organizations.some((org) =>
      org.projectIds.includes(input.projectId),
    );
  }
  return principal.organizations.some((org) => org.orgId === input.orgId);
}

/** assertCanUpdateApiKey throws a 401 or 403 unless the caller may rename the input's api key */
function assertCanUpdateApiKey(
  ctx: ServerContext,
  input: UpdateApiKeyInput,
): void {
  switch (input.scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: input.projectId,
      });
    case "USER":
      // the lookup only finds the caller's own user key
      return;
    case "ORGANIZATION":
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
  }
}

/** auditedOrgId is the organization a rename is audited under: the input's, or the project key's project's */
function auditedOrgId(apiKey: UpdatableApiKey, input: UpdateApiKeyInput) {
  if (input.scope === "PROJECT") return apiKey.project?.orgId ?? "";
  return input.orgId;
}

/** isGatewayKey reports whether the api key is associated with the gateway or holds a gateway role */
function isGatewayKey(apiKey: UpdatableApiKey): boolean {
  return (
    apiKey.gatewayAssociation !== null || apiKey.roleAssignments.length > 0
  );
}

/** assertGatewayKeyName throws a 400 for a blank gateway key name */
function assertGatewayKeyName(name: string): void {
  if (name.trim().length > 0) return;
  throw new InvalidRequestError(gatewayKeyNameRequired);
}

/** invalidateGatewayResolveCache drops gateway contexts that snapshot the api key's name */
async function invalidateGatewayResolveCache({
  fastHashedSecretKey,
}: UpdatableApiKey): Promise<void> {
  if (!fastHashedSecretKey) return;
  await invalidateGatewayResolveCacheForApiKey(fastHashedSecretKey);
}

/** DeleteApiKeyInput selects one api key of one scope */
export type DeleteApiKeyInput =
  | { scope: "PROJECT"; projectId: string; id: string }
  | { scope: "ORGANIZATION"; orgId: string; id: string }
  | { scope: "USER"; orgId: string; id: string };

/** DeleteApiKeysInput selects keys of one scope: one key, a project's or several projects' keys, or a user's keys */
export type DeleteApiKeysInput =
  | { scope: "PROJECT"; projectId: string; id?: string }
  | { scope: "PROJECT"; projectIds: string[] }
  | { scope: "ORGANIZATION"; orgId: string; id: string; isGatewayKey?: boolean }
  | { scope: "USER"; userId: string; orgId?: string }
  | { scope: "USER"; orgId: string; id: string; isGatewayKey?: boolean };

/** FoundApiKey is an api key as the repository finds it */
type FoundApiKey = Awaited<
  ReturnType<typeof apiKeyRepository.deleteApiKeys>
>[number];

/** UpdateApiKeyInput selects one api key of one scope and its new name */
export type UpdateApiKeyInput = DeleteApiKeyInput & { name: string };

/** UpdatableApiKey is the api key fields a rename reads */
type UpdatableApiKey = NonNullable<
  Awaited<ReturnType<typeof findUpdatableApiKey>>
>;
