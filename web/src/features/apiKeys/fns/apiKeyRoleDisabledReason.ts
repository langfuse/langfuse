import {
  systemRoleAccessRights,
  type OrganizationAction,
  type ProjectAction,
} from "@langfuse/shared/rbac";
import { type SystemRole } from "@langfuse/shared/src/db";

import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

const orgOwnershipAction: OrganizationAction = "organization:manageOwnership";

const projectOwnershipAction: ProjectAction = "projectMembers:manageOwnership";

/** apiKeyRoleDisabledReason explains why the caller can't grant a role on a key's resource: a role that manages ownership needs that permission too. */
export function apiKeyRoleDisabledReason({
  ctx,
  role,
  resource,
}: {
  ctx: AuthorizationContext | undefined;
  role: SystemRole;
  resource: ApiKeyResource;
}): string | undefined {
  if ("orgId" in resource) return orgDisabledReason(ctx, role, resource.orgId);
  return projectDisabledReason(ctx, role, resource.projectId);
}

/** orgDisabledReason requires organization:manageOwnership to grant a role holding it. */
function orgDisabledReason(
  ctx: AuthorizationContext | undefined,
  role: SystemRole,
  orgId: string,
): string | undefined {
  if (!grants(role, "organization", orgOwnershipAction)) return undefined;
  if (hasAccess({ ctx, action: orgOwnershipAction, orgId })) return undefined;
  return "Requires organization owner access";
}

/** grants reports whether the role's catalog policies allow the action on a resource kind. */
function grants(
  role: SystemRole,
  resourceKind: "organization" | "project",
  action: OrganizationAction | ProjectAction,
): boolean {
  return systemRoleAccessRights[role].policies.some(
    (policy) =>
      policy.resourceKind === resourceKind &&
      policy.effect === "ALLOW" &&
      (policy.actions as readonly string[]).includes(action),
  );
}

/** projectDisabledReason requires projectMembers:manageOwnership to grant a role holding it. */
function projectDisabledReason(
  ctx: AuthorizationContext | undefined,
  role: SystemRole,
  projectId: string,
): string | undefined {
  if (!grants(role, "project", projectOwnershipAction)) return undefined;
  if (hasAccess({ ctx, action: projectOwnershipAction, projectId }))
    return undefined;
  return "Requires project owner access";
}

/** ApiKeyResource is the org or project a key is issued on. */
export type ApiKeyResource = { orgId: string } | { projectId: string };
