import { type Session } from "next-auth";

import { logger, withTransaction } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { type PrismaContext } from "@/src/features/context/withPrisma";

/** adminApiKeyId names the instance admin key in audit records */
const adminApiKeyId = "ADMIN_API_KEY";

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
      await auditLog(
        {
          ...toAuditActor({
            ctx,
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

/** toAuditActor names the caller in the organization and project of one deleted key */
function toAuditActor({
  ctx,
  ...params
}: {
  ctx: ServerContext;
  orgId: string;
  projectId?: string;
}): AuditLogActor {
  if ("user" in ctx) {
    return { session: { user: ctx.user, policies: ctx.policies, ...params } };
  }
  const { principal } = ctx;
  if (principal.kind === "apiKey") {
    return { apiKeyId: principal.apiKeyId, ...params };
  }
  if (principal.kind === "user") {
    return { userId: principal.user.id, ...params };
  }
  if (principal.kind === "oauth") {
    return { userId: principal.userId, ...params };
  }
  if (principal.kind === "ephemeral") {
    return { userId: principal.userId, ...params };
  }
  return { apiKeyId: adminApiKeyId, ...params };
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
