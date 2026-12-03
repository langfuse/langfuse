import { type UnauthorizedError } from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  type OrganizationAction,
  type ProjectAction,
} from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import {
  forbiddenError,
  unauthorizedError,
  type AuthorizationContext,
  type Decision,
  type ErrorResult,
  type Principal,
} from "@/src/features/auth/policy/types";

/** checkAccess decides an action on a project or org for a policy context; a missing context (gateway-token auth) is unauthorized and a project none of the principal's orgs owns is forbidden. */
export function checkAccess(
  params: CheckAccessParams,
): Decision | ErrorResult<UnauthorizedError> {
  if (!params.ctx) return unauthorizedError("Missing authz context");
  if ("orgId" in params) return checkOrgAccess(params.ctx, params);
  return checkProjectAccess(params.ctx, params);
}

/** hasAccess reports whether checkAccess allows the action. */
export function hasAccess(params: CheckAccessParams): boolean {
  return checkAccess(params).success;
}

/** assertAccess throws checkAccess's 401 or 403 when it denies the action. */
export function assertAccess(params: CheckAccessParams): void {
  const decision = checkAccess(params);
  if (!decision.success) throw decision.error;
}

/** checkOrgAccess decides an org action in the org's own tenant. */
function checkOrgAccess(
  ctx: AuthorizationContext,
  { action, orgId }: { action: OrganizationAction; orgId: string },
): Decision {
  const org = OrganizationId(orgId);
  return authorize(ctx, org, action, org);
}

/** checkProjectAccess decides a project action in the tenant of the principal's org that owns the project; an admin acts in the wildcard tenant. */
function checkProjectAccess(
  ctx: AuthorizationContext,
  { action, projectId }: { action: ProjectAction; projectId: string },
): Decision {
  const orgId = owningOrgId(ctx.principal, projectId);
  if (!orgId) return forbiddenError();
  return authorize(ctx, OrganizationId(orgId), action, ProjectId(projectId));
}

/** owningOrgId is the principal's org that owns the project, or the wildcard org for an admin. */
function owningOrgId(
  principal: Principal,
  projectId: string,
): string | undefined {
  if (principal.kind === "admin") return "*";
  return principal.organizations.find((o) => o.projectIds.includes(projectId))
    ?.orgId;
}

/** CheckAccessParams is a policy context and a project action on a project or an org action on an org. */
type CheckAccessParams =
  | {
      ctx: AuthorizationContext | undefined;
      action: ProjectAction;
      projectId: string;
    }
  | {
      ctx: AuthorizationContext | undefined;
      action: OrganizationAction;
      orgId: string;
    };
