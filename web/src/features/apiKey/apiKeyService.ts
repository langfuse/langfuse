import {
  InternalServerError,
  LangfuseNotFoundError,
  type UnauthorizedError,
} from "@langfuse/shared";
import { type Prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  type Decision,
  type ErrorResult,
} from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { checkAccess } from "@/src/features/rbac/utils/checkAccess";

/** deleteApiKey authorizes, deletes and audits one API key */
export async function deleteApiKey({
  ctx,
  input: { id, owner },
}: {
  ctx: ServerContext;
  input: { id: string; owner?: ApiKeyOwner };
}) {
  return withTransaction(ctx, async (txCtx, tx) => {
    const apiKey = await findDeletableApiKey(tx, id, owner);
    if (!apiKey) throw new LangfuseNotFoundError("API key not found");
    const decision = authorizeDelete(txCtx, apiKey);
    if (!decision.success) throw decision.error;
    const [deleted] = await deleteApiKeys({
      ctx: txCtx,
      input: {
        id,
        isInAppAgentKey: false,
        ...owner,
      },
    });
    if (!deleted) throw new LangfuseNotFoundError("API key not found");
    const { fastHashedSecretKey: _fastHashedSecretKey, ...deletedKey } =
      deleted;
    return deletedKey;
  });
}

/** findDeletableApiKey loads a non-agent key within the owner */
async function findDeletableApiKey(
  tx: Prisma.TransactionClient,
  id: string,
  owner?: ApiKeyOwner,
) {
  return tx.apiKey.findFirst({
    where: { id, isInAppAgentKey: false, ...owner },
    select: {
      scope: true,
      orgId: true,
      projectId: true,
      userId: true,
      project: { select: { orgId: true } },
      gatewayAssociation: { select: { apiKeyId: true } },
    },
  });
}

/** authorizeDelete authorizes the delete by the key's scope */
function authorizeDelete(
  ctx: ServerContext,
  apiKey: DeletableApiKey,
): Decision | ErrorResult<UnauthorizedError | LangfuseNotFoundError> {
  if (apiKey.scope === "PROJECT") {
    if (!apiKey.projectId) throw ownerlessKeyError(apiKey);
    return checkAccess({
      ctx,
      action: "apiKeys:CUD",
      projectId: apiKey.projectId,
    });
  }
  const orgId = apiKey.orgId ?? apiKey.project?.orgId;
  if (!orgId) throw ownerlessKeyError(apiKey);
  if (apiKey.gatewayAssociation) {
    return authorizeGatewayKeyDelete(ctx, apiKey, orgId);
  }
  return checkAccess({ ctx, action: "organization:CRUD_apiKeys", orgId });
}

/** authorizeGatewayKeyDelete allows gateway managers, and gateway users on their own keys */
function authorizeGatewayKeyDelete(
  ctx: ServerContext,
  apiKey: DeletableApiKey,
  orgId: string,
): Decision | ErrorResult<UnauthorizedError | LangfuseNotFoundError> {
  const manage = checkAccess({ ctx, action: "gateway:manage", orgId });
  if (manage.success || !isOwnKey(ctx, apiKey)) return manage;
  const invoke = checkAccess({ ctx, action: "gateway:invoke", orgId });
  if (invoke.success) return invoke;
  return manage;
}

/** isOwnKey reports whether the key is bound to the calling user */
function isOwnKey(ctx: ServerContext, apiKey: DeletableApiKey): boolean {
  const userId = callerUserId(ctx);
  return userId !== null && apiKey.userId === userId;
}

/** callerUserId is the user a signed-in or ephemeral caller acts as */
function callerUserId({ principal }: ServerContext): string | null {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return null;
}

/** ownerlessKeyError is the 500 for a key missing its scope's project or org */
function ownerlessKeyError(apiKey: DeletableApiKey) {
  return new InternalServerError(
    `${apiKey.scope.toLowerCase()} api key has no owning project or organization`,
  );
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

/** ApiKeyOwner is the project or organization a key must belong to */
type ApiKeyOwner = { projectId: string } | { orgId: string };

/** DeletableApiKey is the key fields a delete decision reads */
type DeletableApiKey = NonNullable<
  Awaited<ReturnType<typeof findDeletableApiKey>>
>;
