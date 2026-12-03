import { legacyApiKeyRoleForScope } from "@langfuse/shared/rbac";
import { type Prisma, type SystemRole } from "@langfuse/shared/src/db";

/** apiKeyRoleAssignmentsSelect selects the unexpired role assignments a key authenticates with. */
export function apiKeyRoleAssignmentsSelect() {
  return {
    where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { systemRole: true },
    orderBy: { createdAt: "asc" },
  } satisfies Prisma.ApiKey$roleAssignmentsArgs;
}

/** withApiKeyRole replaces a listed key's role assignments with the role it authenticates with. */
export function withApiKeyRole<
  T extends { roleAssignments: { systemRole: SystemRole }[] },
>(
  { roleAssignments, ...apiKey }: T,
  scope: "project" | "organization",
): Omit<T, "roleAssignments"> & { role: SystemRole } {
  return {
    ...apiKey,
    // A key without assignments is backfilled with its scope's legacy role when it next authenticates.
    role: roleAssignments[0]?.systemRole ?? legacyApiKeyRoleForScope(scope),
  };
}
