import { logger } from "@langfuse/shared/src/server";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { type PrismaContext } from "@/src/features/context/withPrisma";
import { withTransaction } from "@/src/features/context/withTransaction";

/** deleteApiKeys deletes the api keys and audits each delete as the caller */
export async function deleteApiKeys(
  ctx: ServerContext,
  params: apiKeyRepository.DeleteApiKeysParams,
) {
  return withTransaction(ctx, async (txCtx, tx) => {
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
      await auditLog({
        ctx: txCtx,
        input: {
          resourceType: "apiKey",
          resourceId: apiKey.id,
          action: "delete",
          before: apiKey,
          after: deletionReason(params),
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

/** ServerContext is the authorized caller and the client the service writes through */
type ServerContext = PrismaContext & AuthorizationContext;
