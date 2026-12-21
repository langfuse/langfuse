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

/** DeleteApiKeyInput names one api key and the project or organization it must belong to */
export type DeleteApiKeyInput = { id: string } & (
  | { orgId: string }
  | { projectId: string }
);

/** FoundApiKey is an api key as the repository finds it */
type FoundApiKey = Awaited<
  ReturnType<typeof apiKeyRepository.findApiKeys>
>[number];
