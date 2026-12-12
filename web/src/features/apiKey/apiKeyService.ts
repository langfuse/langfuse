import { type Session } from "next-auth";

import { type Prisma } from "@langfuse/shared/src/db";
import { logger, withTransaction } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import {
  auditLog,
  type AuditLogParams,
} from "@/src/features/audit-logs/auditLog";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { type PrismaContext } from "@/src/features/context/withPrisma";

/** deleteApiKeys deletes the api keys and audits each delete as the caller */
export async function deleteApiKeys(
  ctx: ServerContext,
  params: apiKeyRepository.DeleteApiKeysParams,
) {
  return withTransaction(ctx.prisma, async (tx) => {
    const apiKeys = await apiKeyRepository.deleteApiKeys(tx, params);
    for (const apiKey of apiKeys) {
      const orgId = apiKey.orgId ?? apiKey.project?.orgId;
      if (!orgId) {
        logger.error("Deleted an api key without an owner, skipping audit", {
          apiKeyId: apiKey.id,
          publicKey: apiKey.publicKey,
        });
        continue;
      }
      await auditDelete(
        ctx,
        {
          resourceType: "apiKey",
          resourceId: apiKey.id,
          action: "delete",
          before: apiKey,
          after: deletionReason(params),
          orgId,
          projectId: apiKey.projectId ?? undefined,
        },
        tx,
      );
    }
    return apiKeys;
  });
}

/** auditDelete audits one deleted key as the session's user or the caller ctx authorizes */
async function auditDelete(
  ctx: ServerContext,
  log: AuditLogParams,
  tx: Prisma.TransactionClient,
) {
  if (!("user" in ctx)) return auditLog(ctx, log, tx);
  const { orgId, projectId, ...change } = log;
  const session = { user: ctx.user, policies: ctx.policies, orgId, projectId };
  return auditLog({ ...change, session }, tx);
}

/** deletionReason is what deleting a user's keys records on each of them */
function deletionReason(params: apiKeyRepository.DeleteApiKeysParams) {
  if (!("userId" in params)) return undefined;
  return { reason: "user_unbound", userId: params.userId };
}

/** SessionContext is a signed-in user's session */
type SessionContext = { user: NonNullable<Session["user"]> } & Pick<
  Session,
  "policies"
>;

/** CallerContext is the authenticated caller of the service */
type CallerContext = SessionContext | AuthorizationContext;

/** ServerContext is the caller and the client the service writes through */
type ServerContext = PrismaContext & CallerContext;
