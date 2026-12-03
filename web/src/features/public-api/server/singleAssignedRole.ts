import { type SystemRole } from "@langfuse/shared/src/db";

/** singleAssignedRole is an API key's role when exactly one is assigned, else null. */
export function singleAssignedRole(
  roleAssignments: { systemRole: SystemRole }[],
): SystemRole | null {
  return roleAssignments.length === 1
    ? (roleAssignments[0]?.systemRole ?? null)
    : null;
}
