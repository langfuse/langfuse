import { type ApiKey, type SystemRole } from "@langfuse/shared/src/db";
import { singleAssignedRole } from "@/src/features/public-api/server/singleAssignedRole";

/** apiKeyDeletionAuditInclude loads the role assignments apiKeyDeletionAuditSnapshot reads the key's role from. */
export const apiKeyDeletionAuditInclude = {
  roleAssignments: { select: { systemRole: true } },
} as const;

/**
 * apiKeyDeletionAuditSnapshot is the `before` of an `apiKey.delete` audit
 * event. Role assignments cascade with the key, so it must be built from a row
 * loaded before deletion.
 */
export function apiKeyDeletionAuditSnapshot(
  apiKey: Pick<
    ApiKey,
    "id" | "publicKey" | "fastHashedSecretKey" | "expiresAt"
  > & { roleAssignments: { systemRole: SystemRole }[] },
) {
  return {
    id: apiKey.id,
    publicKey: apiKey.publicKey,
    fastHashedSecretKey: apiKey.fastHashedSecretKey,
    role: singleAssignedRole(apiKey.roleAssignments),
    expiresAt: apiKey.expiresAt,
  };
}
