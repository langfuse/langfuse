import { type SystemRole } from "@langfuse/shared/src/db";
import { getSystemRoles } from "@langfuse/shared/rbac";

import { withoutGatewayRole } from "@/src/features/ai-gateway/fns/withoutGatewayRole";
import { rolePermissionCount } from "@/src/features/rbac/components/RolePermissionList";

/** apiKeyRolesOfferedForScope lists the roles the create dialog offers for a scope, most permissions first. */
export function apiKeyRolesOfferedForScope(
  scope: "project" | "organization" | "user",
): SystemRole[] {
  return withoutGatewayRole(
    getSystemRoles({ owner: scope, principal: "apiKey", legacy: false }),
  ).toSorted((a, b) => rolePermissionCount(b) - rolePermissionCount(a));
}
