import { type Session } from "next-auth";

import { withTransaction } from "@langfuse/shared/src/server";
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
  params: DeleteApiKeyParams,
): Promise<DeletedApiKey[]> {
  return withTransaction(ctx.prisma, async (tx) => {
    const apiKeys = await apiKeyRepository.deleteApiKeys(
      tx,
      toRepoDeleteApiKeyParams(params),
    );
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

/** toRepoDeleteApiKeyParams translates the service params for the repository; a key deleted by id is never an in-app agent key */
function toRepoDeleteApiKeyParams(
  params: DeleteApiKeyParams,
): RepoDeleteApiKeyParams {
  if (!("apiKeyId" in params)) return params;
  const { apiKeyId, ...owner } = params;
  return { id: apiKeyId, isInAppAgentKey: false, ...owner };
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

/** DeleteApiKeyParams names one key, the keys of one or several projects, or a user's keys in one or every organization */
type DeleteApiKeyParams =
  // the owner keeps a delete by id inside the project or organization the caller was authorized for
  | { apiKeyId: string; projectId: string }
  | { apiKeyId: string; orgId: string }
  | { projectId: string }
  | { projectIds: string[] }
  | { userId: string; orgId?: string };

/** RepoDeleteApiKeyParams are the params the repository deletes api keys by */
type RepoDeleteApiKeyParams = Parameters<
  typeof apiKeyRepository.deleteApiKeys
>[1];

/** DeletedApiKey is the non-secret snapshot of a deleted key */
type DeletedApiKey = Awaited<
  ReturnType<typeof apiKeyRepository.deleteApiKeys>
>[number];

/** SessionContext is a signed-in user's session */
type SessionContext = { user: NonNullable<Session["user"]> } & Pick<
  Session,
  "policies"
>;

/** CallerContext is the authenticated caller of the service */
export type CallerContext = SessionContext | AuthorizationContext;

/** ServerContext is the caller and the client the service writes through */
type ServerContext = PrismaContext & CallerContext;
