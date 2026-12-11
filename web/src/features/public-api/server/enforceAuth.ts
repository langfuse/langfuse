import { type NextApiRequest } from "next";
import { type Span } from "@opentelemetry/api";

import {
  type ForbiddenError,
  type InternalServerError,
  type LangfuseNotFoundError,
  type ServiceUnavailableError,
  type UnauthorizedError,
} from "@langfuse/shared";
import {
  addUserToSpan,
  instrumentAsync,
  type ApiAccessScope,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import {
  isOrgAction,
  OrganizationId,
  ProjectId,
  type Action,
  type ResourceId,
  type TenantId,
} from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { toApiAccessScope } from "@/src/features/public-api/server/toApiAccessScope";
import {
  forbiddenError,
  notFoundError,
  type AuthorizationContext,
  type Decision,
  type ErrorResult,
  type Principal,
  type Success,
} from "@/src/features/auth/policy/types";

/** __dangerouslySkipAuthz skips the connection-level action check for routes that authorize each call themselves. */
export const __dangerouslySkipAuthz = "__dangerouslySkipAuthz" as const;

/** orgIdHeader selects the target org. */
const orgIdHeader = "langfuse-organization-id";

/** projectIdHeader selects the target project for keys without a bound project. */
const projectIdHeader = "langfuse-project-id";

/** EnforceAuthParams is the request, the connection action, and the request's key-kind opt-ins. */
export type EnforceAuthParams = {
  req: NextApiRequest;
  action: ApiAction;
  allowInAppAgentKey?: boolean;
  isAdminApiKeyAuthAllowed?: boolean;
  /** The resource OAuth access tokens must be issued for; the Langfuse API by default. */
  oauthResource?: string;
  /**
   * Admits an OAuth token that names no project, scoped to its organization
   * only, on a route that skips authz: the route must then open each project
   * with authorizeOAuthProject.
   */
  allowOrgWideOAuth?: boolean;
};

/** ApiAction is the action a route authorizes at the connection, or the explicit opt-out. */
type ApiAction = Action | typeof __dangerouslySkipAuthz;

/** AccessResult is the seam's success outcome: the resolved ApiAccessScope and the context that authorized it. */
type AccessResult = Success & {
  scope: ApiAccessScope;
  ctx: AuthorizationContext;
};

/** EnforceAuthResult is the authorized scope, or the typed error the route renders. */
export type EnforceAuthResult =
  | AccessResult
  | ErrorResult<
      | UnauthorizedError
      | InternalServerError
      | ForbiddenError
      | LangfuseNotFoundError
      | ServiceUnavailableError
    >;

/** ResolvedOrg is org target resolution's success outcome. */
type ResolvedOrg = Success & { orgId: string };

/** ResolvedProject is project target resolution's success outcome. */
type ResolvedProject = Success & { projectId: string };

/** enforceAuth authenticates the request and authorizes the action for the given endpoint, or only resolves context when the route skips authz (combines authz and authn). */
export async function enforceAuth({
  req,
  action,
  allowInAppAgentKey,
  isAdminApiKeyAuthAllowed,
  oauthResource,
  allowOrgWideOAuth,
}: EnforceAuthParams): Promise<EnforceAuthResult> {
  return instrumentAsync({ name: "api-auth-enforce" }, async (span) => {
    span.setAttribute("langfuse.authz.action", action);
    const auth = await authenticator.authenticate({
      headers: req.headers,
      allowInAppAgentKey: allowInAppAgentKey,
      isAdminApiKeyAuthAllowed: isAdminApiKeyAuthAllowed,
      oauthResource,
    });
    if (!auth.success) return auth;

    const { context } = auth;
    switch (context.principal.kind) {
      case "admin":
        return enforceAdminAuthz(context, req, action, span);
      case "apiKey":
        return enforceApiKeyAuthz(context, req, action, span);
      case "oauth":
        return enforceOAuthAuthz(context, req, action, span, allowOrgWideOAuth);
      default:
        return infrastructureError(`Unexpected principal on the public api`);
    }
  });
}

/** enforceAdminAuthz resolves, authorizes, and scopes a self-host admin-key request against its target project; the authenticator admits admin keys only on opted-in, non-Cloud routes. */
async function enforceAdminAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  action: ApiAction,
  span: Span,
): Promise<EnforceAuthResult> {
  const projectId = getHeaderProjectId(req);
  if (!projectId) return forbiddenError(`Missing '${projectIdHeader}' header`);
  addUserToSpan({ projectId }, span);

  const org = await lookupProjectOrgId(projectId);
  if (!org.success) return org;
  addUserToSpan({ orgId: org.orgId }, span);

  const decision = authorizeAction(
    context,
    OrganizationId(org.orgId),
    action,
    ProjectId(projectId),
  );
  if (!decision.success) return decision;

  return access(context, org.orgId, projectId);
}

/** enforceApiKeyAuthz records key metadata and dispatches authorization by action scope. */
function enforceApiKeyAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  action: ApiAction,
  span: Span,
): EnforceAuthResult {
  if (context.principal.kind !== "apiKey") {
    return infrastructureError(`Unexpected principal on the public api`);
  }
  const { apiKeyId, publicKey } = context.principal;
  addUserToSpan({ apiKeyId, publicKey }, span);
  if (action !== __dangerouslySkipAuthz && isOrgAction(action)) {
    return enforceOrgAuthz(context, req, action, span);
  }
  return enforceProjectAuthz(context, req, action, span);
}

/** enforceOAuthAuthz authorizes an OAuth access token's request against the project it names, within the one organization its grant is bound to; organization actions are out of its reach. */
async function enforceOAuthAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  action: ApiAction,
  span: Span,
  allowOrgWideOAuth = false,
): Promise<EnforceAuthResult> {
  const { principal } = context;
  if (principal.kind !== "oauth") {
    return infrastructureError(`Unexpected principal on the public api`);
  }
  addUserToSpan({ userId: principal.userId }, span);
  if (action !== __dangerouslySkipAuthz && isOrgAction(action)) {
    return forbiddenError(
      "OAuth access tokens cannot perform organization actions",
    );
  }
  if (!getProjectId(context, req).success) {
    if (allowOrgWideOAuth && action === __dangerouslySkipAuthz) {
      const orgId = getBoundOrgId(context);
      if (!orgId) return infrastructureError(`Missing bound org on credential`);
      return access(context, orgId);
    }
    return missingOAuthProjectError(principal, context.policies);
  }
  const result = enforceProjectAuthz(context, req, action, span);
  if (!result.success || action !== __dangerouslySkipAuthz) return result;

  // A route that authorizes each call itself must still not open a project
  // where the user has no role.
  const { orgId, projectId } = result.scope;
  if (!projectId || !userCanReadProject(context, orgId, projectId)) {
    return notFoundError("Project not found or you don't have access to it");
  }
  return result;
}

/** userCanReadProject checks the user's own roles, the first policy set of an OAuth context, leaving the token's scopes aside. */
function userCanReadProject(
  context: AuthorizationContext,
  orgId: string,
  projectId: string,
): boolean {
  return authorize(
    { policies: context.policies.slice(0, 1) },
    OrganizationId(orgId),
    "project:read",
    ProjectId(projectId),
  ).success;
}

/** ownsProject reports whether the project belongs to one of the key's organizations. */
const ownsProject = (principal: Principal, projectId: string) =>
  "organizations" in principal &&
  principal.organizations.some((o) => o.projectIds.includes(projectId));

/**
 * authorizeOAuthProject opens one project of an OAuth token's organization,
 * for a route that admitted the token org-wide: the project must belong to the
 * organization and the user must be able to read it. The caller still
 * authorizes each action against the returned context.
 */
export function authorizeOAuthProject(
  context: AuthorizationContext,
  projectId: string,
): EnforceAuthResult {
  if (context.principal.kind !== "oauth") {
    return infrastructureError(`Unexpected principal on the public api`);
  }
  const orgId = getBoundOrgId(context);
  if (!orgId) return infrastructureError(`Missing bound org on credential`);
  if (
    !ownsProject(context.principal, projectId) ||
    !userCanReadProject(context, orgId, projectId)
  ) {
    return notFoundError("Project not found or you don't have access to it");
  }
  return access(context, orgId, projectId);
}

/**
 * listOAuthProjects lists the projects of an OAuth token's organization that
 * both the user and the token may read, by name.
 */
export async function listOAuthProjects(
  context: AuthorizationContext,
  take = 100,
): Promise<{ id: string; name: string }[]> {
  const { principal, policies } = context;
  if (principal.kind !== "oauth") return [];
  const [organization] = principal.organizations;
  if (!organization) return [];
  const { orgId } = organization;
  // Both policy sets: a token without project:read doesn't get to list names.
  const projectIds = organization.projectIds.filter(
    (projectId) =>
      authorize(
        { policies },
        OrganizationId(orgId),
        "project:read",
        ProjectId(projectId),
      ).success,
  );
  if (projectIds.length === 0) return [];
  return prisma.project.findMany({
    where: { id: { in: projectIds }, deletedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
    take,
  });
}

/** missingOAuthProjectError tells an OAuth client how to name its project and lists the ones the user can use, as its token covers a whole organization. */
async function missingOAuthProjectError(
  principal: Extract<Principal, { kind: "oauth" }>,
  policies: AuthorizationContext["policies"],
): Promise<EnforceAuthResult> {
  const [organization] = principal.organizations;
  const { orgId } = organization;
  try {
    const projects = await listOAuthProjects({ principal, policies }, 50);
    const list =
      projects.length > 0
        ? ` Projects you can use: ${projects.map(({ id, name }) => `${name} (${id})`).join(", ")}.`
        : "";
    return forbiddenError(
      `This OAuth access token covers an organization. Name the project with the '${projectIdHeader}' header or the 'projectId' query parameter.${list}`,
    );
  } catch (error) {
    return infrastructureError(
      `failed to list projects of org ${orgId}`,
      error,
    );
  }
}

/** enforceOrgAuthz resolves, authorizes, and scopes an organization-scoped api-key request. */
function enforceOrgAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  action: ApiAction,
  span: Span,
): EnforceAuthResult {
  const org = getOrgId(context, req);
  if (!org.success) return org;
  addUserToSpan({ orgId: org.orgId }, span);

  const decision = authorizeAction(
    context,
    OrganizationId(org.orgId),
    action,
    OrganizationId(org.orgId),
  );
  if (!decision.success) return decision;

  return access(context, org.orgId);
}

/** enforceProjectAuthz resolves, authorizes, and scopes a project-scoped api-key or OAuth request against its bound org; an organization key naming a project outside its org is told the project does not exist, as the route handlers do. */
function enforceProjectAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  action: ApiAction,
  span: Span,
): EnforceAuthResult {
  const project = getProjectId(context, req);
  if (!project.success) return project;
  addUserToSpan({ projectId: project.projectId }, span);

  if (!ownsProject(context.principal, project.projectId)) {
    return notFoundError("Project not found or you don't have access to it");
  }

  const orgId = getBoundOrgId(context);
  if (!orgId) return infrastructureError(`Missing bound org on credential`);
  addUserToSpan({ orgId }, span);

  const decision = authorizeAction(
    context,
    OrganizationId(orgId),
    action,
    ProjectId(project.projectId),
  );
  if (!decision.success) return decision;

  return access(context, orgId, project.projectId);
}

/** authorizeAction authorizes against a given action within a tenant, or passes when the route skips authz and authorizes each call itself. */
function authorizeAction(
  context: AuthorizationContext,
  tenant: TenantId,
  action: ApiAction,
  resource: ResourceId,
): Decision {
  if (action === __dangerouslySkipAuthz) return { success: true };
  return authorize(context, tenant, action, resource);
}

/** getOrgId resolves the target org the key's bound org and the header agree on. */
function getOrgId(
  context: AuthorizationContext,
  req: NextApiRequest,
): ResolvedOrg | ErrorResult<ForbiddenError> {
  const requested = [getHeaderOrgId(req), getBoundOrgId(context)];
  const orgId = first(requested);
  if (!equal(requested) || !orgId) {
    return forbiddenError();
  }

  return { success: true, orgId };
}

/** getProjectId prioritizes the bound project, then the query parameter, then the header, refusing a bound key whose path names another project. */
function getProjectId(
  context: AuthorizationContext,
  req: NextApiRequest,
): ResolvedProject | ErrorResult<ForbiddenError> {
  const boundProjectId = getBoundProjectId(context);
  if (!equal([boundProjectId, getPathProjectId(req)])) {
    return forbiddenError();
  }

  const projectId =
    boundProjectId ?? getUrlProjectId(req) ?? getHeaderProjectId(req);
  if (!projectId) {
    return forbiddenError();
  }

  return { success: true, projectId };
}

/** lookupProjectOrgId reads a project's org from the database, 404ing when the project is absent. */
async function lookupProjectOrgId(
  projectId: string,
): Promise<
  | ResolvedOrg
  | ErrorResult<
      LangfuseNotFoundError | InternalServerError | ServiceUnavailableError
    >
> {
  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId, deletedAt: null },
      select: { orgId: true },
    });
    if (!project) {
      return notFoundError("Project not found");
    }
    return { success: true, orgId: project.orgId };
  } catch (error) {
    return infrastructureError(`failed to load project ${projectId}`, error);
  }
}

/** getBoundOrgId returns the org an api key or OAuth token is bound to. */
function getBoundOrgId(context: AuthorizationContext): string | undefined {
  if (!("boundResource" in context.principal)) return undefined;
  return context.principal.boundResource.orgId;
}

/** getBoundProjectId returns the project an api key is bound to, when it is project-scoped. */
function getBoundProjectId(context: AuthorizationContext): string | undefined {
  if (context.principal.kind !== "apiKey") return undefined;
  return context.principal.boundResource.projectId;
}

/** getHeaderOrgId returns the target org from the header. */
function getHeaderOrgId(req: NextApiRequest): string | undefined {
  return getHeaderValue(req, orgIdHeader);
}

/** getHeaderProjectId returns the target project from the header. */
function getHeaderProjectId(req: NextApiRequest): string | undefined {
  return getHeaderValue(req, projectIdHeader);
}

/** getUrlProjectId returns the target project from the URL param. */
function getUrlProjectId(req: NextApiRequest): string | undefined {
  return typeof req.query.projectId === "string"
    ? req.query.projectId
    : undefined;
}

/** getPathProjectId returns the URL projectId only when it is a path segment, ignoring a query-string projectId. */
function getPathProjectId(req: NextApiRequest): string | undefined {
  const projectId = getUrlProjectId(req);
  if (!projectId || isQueryOnly(req.url, projectId)) return undefined;
  return projectId;
}

/** isQueryOnly reports whether a value is absent from the url's path, failing closed when the path is missing or undecodable. */
function isQueryOnly(url: string | undefined, value: string): boolean {
  if (!url) return false;
  const path = url.split("?")[0] ?? "";
  try {
    return !path.split("/").map(decodeURIComponent).includes(value);
  } catch {
    return false;
  }
}

/** getHeaderValue prefers the X-prefixed alias and normalizes repeated headers to their first value. */
function getHeaderValue(
  req: NextApiRequest,
  header: string,
): string | undefined {
  const value = req.headers[`x-${header}`] ?? req.headers[header];
  return (Array.isArray(value) ? value[0] : value) || undefined;
}

/** equal returns true when every defined value agrees. */
function equal(os: (string | undefined)[]): boolean {
  let prev: string | undefined;
  for (const o of os) {
    if (prev && o && prev !== o) return false;
    if (o) prev = o;
  }
  return true;
}

/** first returns the first defined value. */
function first(os: (string | undefined)[]): string | undefined {
  return os.find((o) => o !== undefined);
}

/** access is returned when the enforceAuth grants access */
function access(
  context: AuthorizationContext,
  orgId: string,
  projectId?: string,
): AccessResult {
  return {
    success: true,
    scope: toApiAccessScope(context.principal, {
      orgId: orgId,
      projectId: projectId ?? null,
    }),
    ctx: context,
  };
}

/** @internal */
export const __test = {
  getOrgId,
  getProjectId,
};
