import { legacyApiKeyRoleForScope } from "@langfuse/shared/rbac";
import { type Prisma, type SystemRole } from "@langfuse/shared/src/db";

/** apiKeyRoleAssignmentsSelect selects the unexpired role assignments a key authenticates with. */
export function apiKeyRoleAssignmentsSelect() {
  return {
    where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { systemRole: true },
  } satisfies Prisma.ApiKey$roleAssignmentsArgs;
}

/** withApiKeyRole replaces a listed key's role assignments with the role it authenticates with, or null when it holds several. */
export function withApiKeyRole<
  T extends { roleAssignments: { systemRole: SystemRole }[] },
>(
  { roleAssignments, ...apiKey }: T,
  scope: "project" | "organization",
): Omit<T, "roleAssignments"> & { role: SystemRole | null } {
  return { ...apiKey, role: resolveRole(roleAssignments, scope) };
}

function resolveRole(
  roleAssignments: { systemRole: SystemRole }[],
  scope: "project" | "organization",
): SystemRole | null {
  // A key without assignments is backfilled with its scope's legacy role on its next request.
  if (roleAssignments.length === 0) return legacyApiKeyRoleForScope(scope);
  if (roleAssignments.length === 1)
    return roleAssignments[0]?.systemRole ?? null;
  return null;
}
