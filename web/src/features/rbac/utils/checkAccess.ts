import {
  type LangfuseNotFoundError,
  type UnauthorizedError,
} from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  type OrganizationAction,
  type ProjectAction,
  type TenantId,
} from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import {
  notFoundError,
  unauthorizedError,
  type AuthorizationContext,
  type Decision,
  type ErrorResult,
} from "@/src/features/auth/policy/types";

/**
 * checkAccess decides an action on a project or org, hiding one outside the principal's orgs
 * @internal
 */
export function checkAccess(
  params: CheckAccessParams,
): Decision | ErrorResult<UnauthorizedError | LangfuseNotFoundError> {
  if (!params.ctx) return unauthorizedError();
  if ("orgId" in params) return checkOrgAccess(params.ctx, params);
  return checkProjectAccess(params.ctx, params);
}

/** hasAccess reports whether checkAccess allows the action. */
export function hasAccess(params: CheckAccessParams): boolean {
  return checkAccess(params).success;
}

/** assertAccess throws when checkAccess denies the action */
export function assertAccess(params: CheckAccessParams): void {
  const decision = checkAccess(params);
  if (!decision.success) throw decision.error;
}

/** checkOrgAccess decides an org action, hiding an org outside the principal's orgs */
function checkOrgAccess(
  ctx: AuthorizationContext,
  { action, orgId }: { action: OrganizationAction; orgId: string },
): Decision | ErrorResult<LangfuseNotFoundError> {
  if (!isMember(ctx, orgId)) return notFoundError();
  const org = OrganizationId(orgId);
  return authorize(ctx, org, action, org);
}

/** isMember reports whether the principal belongs to the org; admins belong to every org */
function isMember(ctx: AuthorizationContext, orgId: string): boolean {
  if (ctx.principal.kind === "admin") return true;
  return ctx.principal.organizations.some((org) => org.orgId === orgId);
}

/** checkProjectAccess decides a project action, hiding a project outside the principal's orgs */
function checkProjectAccess(
  ctx: AuthorizationContext,
  { action, projectId }: { action: ProjectAction; projectId: string },
): Decision | ErrorResult<LangfuseNotFoundError> {
  const tenant = getTenant(ctx, projectId);
  if (!tenant) return notFoundError();
  return authorize(ctx, tenant, action, ProjectId(projectId));
}

/** getTenant is the principal's org that lists the project, or the wildcard org for an admin. */
function getTenant(
  ctx: AuthorizationContext,
  projectId: string,
): TenantId | undefined {
  if (ctx.principal.kind === "admin") return OrganizationId("*");
  const org = ctx.principal.organizations.find((o) =>
    o.projectIds.includes(projectId),
  );
  if (!org) return undefined;
  return OrganizationId(org.orgId);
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
