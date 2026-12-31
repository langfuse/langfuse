import {
  systemRoleAccessRights,
  type OrganizationAction,
} from "@langfuse/shared/rbac";
import { type SystemRole } from "@langfuse/shared/src/db";

import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

const ownershipAction: OrganizationAction = "organization:manageOwnership";

/** apiKeyRoleDisabledReason explains why the caller can't grant a role on a key's resource: a role that manages org ownership needs that permission too. */
export function apiKeyRoleDisabledReason({
  ctx,
  role,
  resource,
}: {
  ctx: AuthorizationContext | undefined;
  role: SystemRole;
  resource: ApiKeyResource;
}): string | undefined {
  if (!("orgId" in resource)) return undefined;
  if (!grantsOwnership(role)) return undefined;
  if (hasAccess({ ctx, action: ownershipAction, orgId: resource.orgId }))
    return undefined;
  return "Requires organization owner access";
}

/** grantsOwnership reports whether the role's catalog policies allow organization:manageOwnership. */
function grantsOwnership(role: SystemRole): boolean {
  return systemRoleAccessRights[role].policies.some(
    (policy) =>
      policy.resourceKind === "organization" &&
      policy.effect === "ALLOW" &&
      policy.actions.includes(ownershipAction),
  );
}

/** ApiKeyResource is the org or project a key is issued on. */
export type ApiKeyResource = { orgId: string } | { projectId: string };
