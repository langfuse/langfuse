import { type UnauthorizedError } from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  type OrganizationAction,
  type ProjectAction,
  type TenantId,
} from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import {
  forbiddenError,
  unauthorizedError,
  type AuthorizationContext,
  type Decision,
  type ErrorResult,
} from "@/src/features/auth/policy/types";

/**
 * checkAccess decides an action on a project or org for a policy context; a missing context (gateway-token auth) is unauthorized and a project outside every org of the principal, or outside the given org, is forbidden.
 * @internal
 */
export function checkAccess(
  params: CheckAccessParams,
): Decision | ErrorResult<UnauthorizedError> {
  if (!params.ctx) return unauthorizedError();
  if ("projectId" in params) return checkProjectAccess(params.ctx, params);
  return checkOrgAccess(params.ctx, params);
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

/** checkProjectAccess decides a project action in the project's tenant, forbidding a project outside the principal's orgs or the given org. */
function checkProjectAccess(
  ctx: AuthorizationContext,
  {
    action,
    projectId,
    orgId,
  }: { action: ProjectAction; projectId: string; orgId?: string },
): Decision {
  const tenant = getTenant(ctx, projectId, orgId);
  if (!tenant) return forbiddenError();
  return authorize(ctx, tenant, action, ProjectId(projectId));
}

/** getTenant is the principal's org that lists the project, limited to orgId when given, or the wildcard org for an admin. */
function getTenant(
  ctx: AuthorizationContext,
  projectId: string,
  orgId?: string,
): TenantId | undefined {
  if (ctx.principal.kind === "admin") return OrganizationId("*");
  const org = ctx.principal.organizations.find(
    (o) =>
      o.projectIds.includes(projectId) &&
      (orgId === undefined || o.orgId === orgId),
  );
  if (!org) return undefined;
  return OrganizationId(org.orgId);
}

/** CheckAccessParams is a policy context and a project action on a project, optionally required to belong to an org, or an org action on an org. */
type CheckAccessParams =
  | {
      ctx: AuthorizationContext | undefined;
      action: ProjectAction;
      projectId: string;
      orgId?: string;
    }
  | {
      ctx: AuthorizationContext | undefined;
      action: OrganizationAction;
      orgId: string;
    };
