import { type SystemRole } from "@langfuse/shared/src/db";
import { getSystemRoles } from "@langfuse/shared/rbac";

import { withoutGatewayRole } from "@/src/features/ai-gateway/fns/withoutGatewayRole";

/** apiKeyRoleOrder lists the roles shown first in the picker; the rest follow in catalog order. */
const apiKeyRoleOrder: SystemRole[] = ["OWNER", "ADMIN", "VIEWER", "MEMBER"];

/** apiKeyRolesOfferedForScope lists the roles the create dialog offers for a scope, in picker order. */
export function apiKeyRolesOfferedForScope(
  scope: "project" | "organization" | "user",
): SystemRole[] {
  return sortApiKeyRoles(
    withoutGatewayRole(
      getSystemRoles({ owner: scope, principal: "apiKey", legacy: false }),
    ),
  );
}

/** sortApiKeyRoles puts apiKeyRoleOrder roles first, keeping catalog order for the rest. */
function sortApiKeyRoles(roles: SystemRole[]): SystemRole[] {
  const rank = (role: SystemRole) => {
    const index = apiKeyRoleOrder.indexOf(role);
    if (index === -1) return apiKeyRoleOrder.length;
    return index;
  };
  return [...roles].sort((a, b) => rank(a) - rank(b));
}
