import { LangfuseNotFoundError } from "@langfuse/shared";
import { type ApiKeyScope, type Prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess } from "@/src/features/rbac/utils/checkAccess";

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
  switch (scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: projectId ?? "",
      });
    case "USER":
      if (userId === principalUserId(ctx.principal)) return;
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: orgId ?? "",
      });
    case "ORGANIZATION":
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

/** byId selects the api key by id in the project or organization it belongs to */
function byId({
  id,
  scope,
  orgId,
  projectId,
}: ApiKeyRow): apiKeyRepository.DeleteApiKeysParams {
  if (scope === "PROJECT") {
    return { id, isInAppAgentKey: false, projectId: projectId ?? "" };
  }
  return { id, isInAppAgentKey: false, orgId: orgId ?? "" };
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
