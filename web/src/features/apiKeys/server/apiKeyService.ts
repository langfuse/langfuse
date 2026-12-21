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
  await withTransaction(ctx, async (txCtx, tx) => {
    const [apiKey] = await apiKeyRepository.findApiKeys(tx, byId(input));
    if (!apiKey) throw new LangfuseNotFoundError();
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
          action: "organization:CRUD_apiKeys",
          orgId: input.orgId ?? "",
        })
      ) {
        return;
      }
      return assertAccess({
        ctx,
        action: "organizationMembers:CUD",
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

/** byId selects the api key input names in its project, or in its organization or one of the organization's projects */
function byId(input: DeleteApiKeyInput): apiKeyRepository.FindApiKeysParams {
  if ("projectId" in input) {
    return { id: input.id, isInAppAgentKey: false, projectId: input.projectId };
  }
  return { id: input.id, isInAppAgentKey: false, inOrg: input.orgId };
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

/** DeleteApiKeyInput names one api key and the project or organization it must belong to */
export type DeleteApiKeyInput = { id: string } & (
  | { orgId: string }
  | { projectId: string }
);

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
