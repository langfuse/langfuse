import { type SystemRole } from "@langfuse/shared/src/db";

import { apiKeyRoleDisplay } from "@/src/features/apiKey/fns/apiKeyRoleDisplay";
import { apiKeyRolesOfferedForScope } from "@/src/features/apiKey/fns/apiKeyRolesOfferedForScope";
import { type RoleDisplay } from "@/src/features/rbac/components/roleDisplay";

/** apiKeyPermissionSetDisplay presents an offered role, or undefined for an unnamed legacy permission set. */
export function apiKeyPermissionSetDisplay(
  role: SystemRole,
  scope: "project" | "organization",
): RoleDisplay | undefined {
  if (!apiKeyRolesOfferedForScope(scope).includes(role)) return undefined;
  return apiKeyRoleDisplay(role);
}
