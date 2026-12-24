import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import {
  type Permission,
  type PermissionLimit,
} from "@/src/features/rbac/components/RolePermissionList";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** apiKeyCallerLimit limits the caller's own user key to what they hold: an org action on the org, a project action on any of its projects. */
export function apiKeyCallerLimit({
  ctx,
  orgId,
}: {
  ctx: AuthorizationContext | undefined;
  orgId: string;
}): PermissionLimit {
  const projectIds = orgProjectIds(ctx, orgId);
  return {
    label: "Limited by your permissions",
    isHeld: (permission) => holds(ctx, orgId, projectIds, permission),
  };
}

/** orgProjectIds lists the org's projects the principal can see. */
function orgProjectIds(
  ctx: AuthorizationContext | undefined,
  orgId: string,
): string[] {
  if (!ctx || ctx.principal.kind === "admin") return [];
  const org = ctx.principal.organizations.find((o) => o.orgId === orgId);
  return org?.projectIds ?? [];
}

/** holds reports whether ctx allows the permission on the org or any of the projects. */
function holds(
  ctx: AuthorizationContext | undefined,
  orgId: string,
  projectIds: string[],
  permission: Permission,
): boolean {
  if (permission.resourceKind === "organization")
    return hasAccess({ ctx, action: permission.action, orgId });
  return projectIds.some((projectId) =>
    hasAccess({ ctx, action: permission.action, projectId }),
  );
}
