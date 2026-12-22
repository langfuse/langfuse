import { LangfuseNotFoundError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess, hasAccess } from "@/src/features/rbac/utils/checkAccess";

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
