import { type Prisma, type SystemRole } from "@langfuse/shared/src/db";

/** apiKeyRoleAssignmentsSelect selects the unexpired role assignments a key authenticates with. */
export function apiKeyRoleAssignmentsSelect() {
  return {
    where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { systemRole: true },
  } satisfies Prisma.ApiKey$roleAssignmentsArgs;
}

/** withApiKeyRole replaces a listed key's role assignments with its role, or null unless exactly one is assigned. */
export function withApiKeyRole<
  T extends { roleAssignments: { systemRole: SystemRole }[] },
>({
  roleAssignments,
  ...apiKey
}: T): Omit<T, "roleAssignments"> & { role: SystemRole | null } {
  return {
    ...apiKey,
    role:
      roleAssignments.length === 1
        ? (roleAssignments[0]?.systemRole ?? null)
        : null,
  };
}
