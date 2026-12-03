import { type ApiKey, type SystemRole } from "@langfuse/shared/src/db";

/** apiKeyDeletionAuditInclude loads the role assignments apiKeyDeletionAuditSnapshot reads the key's role from. */
export const apiKeyDeletionAuditInclude = {
  roleAssignments: { select: { systemRole: true } },
} as const;

/**
 * apiKeyDeletionAuditSnapshot is the `before` of an `apiKey.delete` audit
 * event. Role assignments cascade with the key, so it must be built from a row
 * loaded before deletion. The role is reported only when exactly one is
 * assigned, as the Admin API reports it.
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
    role:
      apiKey.roleAssignments.length === 1
        ? (apiKey.roleAssignments[0]?.systemRole ?? null)
        : null,
    expiresAt: apiKey.expiresAt,
  };
}
