import { type Session } from "next-auth";

import {
  prisma,
  type Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import {
  afterCommit,
  invalidateCachedApiKeys,
  withTransaction,
} from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

/** adminApiKeyId names the instance admin key in audit records */
const adminApiKeyId = "ADMIN_API_KEY";

/** deleteApiKeys deletes the api keys, audits each delete as the caller, and invalidates their cache entries once the deletes commit */
export async function deleteApiKeys(
  ctx: ServerContext,
  params: DeleteApiKeyParams,
): Promise<DeletedApiKey[]> {
  return withTransaction(ctx.prisma, async (tx) => {
    const apiKeys = await deleteApiKeyRows(tx, params);
    afterCommit(tx, () => invalidateDeletedApiKeys(apiKeys));
    for (const apiKey of apiKeys) {
      const orgId = apiKey.orgId ?? apiKey.project?.orgId;
      if (!orgId) continue;
      await auditLog(
        {
          ...auditActor(ctx, {
            orgId,
            projectId: apiKey.projectId ?? undefined,
          }),
          resourceType: "apiKey",
          resourceId: apiKey.id,
          action: "delete",
          before: apiKey,
          after: deletionReason(params),
        },
        tx,
      );
    }
    return apiKeys;
  });
}

/** withPrisma returns ctx with the service's writes routed through client, the default client when unset */
export function withPrisma<C extends object>(
  ctx: C,
  client: PrismaClient | Prisma.TransactionClient = prisma,
): C & PrismaContext {
  return { ...ctx, prisma: client };
}

/** deleteApiKeyRows deletes the keys the params name; a key deleted by id is never an in-app agent key */
async function deleteApiKeyRows(
  tx: Prisma.TransactionClient,
  params: DeleteApiKeyParams,
): Promise<DeletedApiKey[]> {
  if (!("apiKeyId" in params))
    return apiKeyRepository.deleteApiKeys(tx, params);
  const { apiKeyId, ...owner } = params;
  const apiKey = await apiKeyRepository.deleteApiKey(tx, {
    id: apiKeyId,
    isInAppAgentKey: false,
    ...owner,
  });
  if (!apiKey) return [];
  return [apiKey];
}

/** invalidateDeletedApiKeys marks the deleted keys' cache entries invalidated */
async function invalidateDeletedApiKeys(apiKeys: DeletedApiKey[]) {
  if (apiKeys.length === 0) return;
  await invalidateCachedApiKeys(apiKeys);
}

/** auditActor names the caller in the organization and project of one deleted key */
function auditActor(
  ctx: ServerContext,
  scope: { orgId: string; projectId?: string },
): AuditLogActor {
  if (!("principal" in ctx)) {
    return { session: { user: ctx.user, policies: ctx.policies, ...scope } };
  }
  const { principal } = ctx;
  if (principal.kind === "apiKey") {
    return { apiKeyId: principal.apiKeyId, ...scope };
  }
  if (principal.kind === "user") {
    return { userId: principal.userId, ...scope };
  }
  return { apiKeyId: adminApiKeyId, ...scope };
}

/** deletionReason is what deleting a user's keys records on each of them */
function deletionReason(params: DeleteApiKeyParams) {
  if (!("userId" in params)) return undefined;
  return { reason: "user_unbound", userId: params.userId };
}

/** DeleteApiKeyParams names one key, a project's keys, or a user's keys in one or every organization */
type DeleteApiKeyParams =
  // the owner keeps a delete by id inside the project or organization the caller was authorized for
  | { apiKeyId: string; projectId: string }
  | { apiKeyId: string; orgId: string }
  | { projectId: string }
  | { userId: string; orgId?: string };

/** DeletedApiKey is the non-secret snapshot of a deleted key */
type DeletedApiKey = Awaited<
  ReturnType<typeof apiKeyRepository.deleteApiKeys>
>[number];

/** SessionContext is a signed-in user's session */
type SessionContext = { user: NonNullable<Session["user"]> } & Pick<
  Session,
  "policies"
>;

/** PrismaContext is the client or transaction the service writes through */
type PrismaContext = { prisma: PrismaClient | Prisma.TransactionClient };

/** CallerContext is the authenticated caller of the service */
export type CallerContext = SessionContext | AuthorizationContext;

/** ServerContext is the caller and the client the service writes through */
type ServerContext = PrismaContext & CallerContext;
