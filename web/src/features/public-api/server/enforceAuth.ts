import { type NextApiRequest } from "next";
import { type Span } from "@opentelemetry/api";

import {
  type ForbiddenError,
  type InternalServerError,
  type InvalidRequestError,
  type LangfuseNotFoundError,
  type ServiceUnavailableError,
  type UnauthorizedError,
  publicKeyPrefix,
  secretKeyPrefix,
} from "@langfuse/shared";
import {
  addUserToSpan,
  instrumentAsync,
  logger,
  recordIncrement,
  type ApiAccessScope,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import {
  isOrgAction,
  OrganizationId,
  ProjectId,
  type Action,
  type OrganizationAction,
  type ProjectAction,
} from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { toApiAccessScope } from "@/src/features/public-api/server/toApiAccessScope";
import { withPrisma } from "@/src/features/context/withPrisma";
import { type ServerContext } from "@/src/features/context/server";
import {
  forbiddenError,
  invalidRequestError,
  notFoundError,
  type AuthorizationContext,
  type Decision,
  type ErrorResult,
  type Success,
} from "@/src/features/auth/policy/types";

/** __dangerouslySkipAuthz skips the connection-level action check for routes that authorize each call themselves. */
export const __dangerouslySkipAuthz = "__dangerouslySkipAuthz" as const;

/** projectIdHeader selects the target project for keys without a bound project. */
const projectIdHeader = "langfuse-project-id";

/** projectIdStat names the span attributes and metric for the project ids a request carries. */
const projectIdStat = "langfuse.authz.project_id";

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
export type AccessResult = Success & {
  scope: ApiAccessScope;
  ctx: ServerContext;
};

/** EnforceAuthResult is the authorized scope, or the typed error the route renders. */
export type EnforceAuthResult =
  | AccessResult
  | ErrorResult<
      | UnauthorizedError
      | InternalServerError
      | InvalidRequestError
      | ForbiddenError
      | LangfuseNotFoundError
      | ServiceUnavailableError
    >;

/** ResolvedOrg is org target resolution's success outcome. */
type ResolvedOrg = Success & { orgId: string };

/** ResolvedProject is project target resolution's success outcome, without a project when the request names none. */
type ResolvedProject = Success & { projectId: string | undefined };

/** ProjectIdMatch is how a request source's project id compares to the resolved project. */
type ProjectIdMatch = "match" | "mismatch" | "absent";

/** enforceAuth authenticates the request, resolves its target, and authorizes the action on it, or only resolves the target when the route skips authz. */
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
        return enforceAdminAuthz(context, req, span, action);
      case "apiKey":
      case "oauth":
        return enforceOAuthAuthz(context, req, action, span, allowOrgWideOAuth);
        return enforceApiKeyAuthz(context, req, span, action);
      default:
        return infrastructureError(`Unexpected principal on the public api`);
    }
  });
}

/** enforceAdminAuthz authorizes a self-host admin-key request against the project it must name; the authenticator admits admin keys only on opted-in, non-Cloud routes. */
async function enforceAdminAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  span: Span,
  action: ApiAction,
): Promise<EnforceAuthResult> {
  const project = getProjectId(context, req, span);
  if (!project.success) return project;
  if (!project.projectId) return missingProjectError();

  const org = await lookupProjectOrgId(project.projectId);
  if (!org.success) return org;
  addUserToSpan({ orgId: org.orgId }, span);

  const decision = checkAccess(context, action, org.orgId, project.projectId);
  if (!decision.success) return decision;
  return access(context, org.orgId, project.projectId);
}

/** enforceApiKeyAuthz authorizes an api-key request on its bound org for org actions, else on the project it names. */
function enforceApiKeyAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  span: Span,
  action: ApiAction,
): EnforceAuthResult {
  if (context.principal.kind !== "apiKey") {
    return infrastructureError(`Unexpected principal on the public api`);
  }
  const { apiKeyId, publicKey } = context.principal;
  addUserToSpan({ apiKeyId, publicKey }, span);

  if (action !== __dangerouslySkipAuthz && isOrgAction(action)) {
    return enforceOrgAuthz(context, span, action);
  }
  return enforceProjectAuthz(context, req, span, action);
}

/** enforceOAuthAuthz authorizes an OAuth access token's request against the project it names, within the one organization its grant is bound to; organization actions are out of its reach. */
async function enforceOAuthAuthz(
/** enforceOrgAuthz authorizes an org action against the api key's bound org. */
function enforceOrgAuthz(
  context: AuthorizationContext,
  span: Span,
  action: OrganizationAction,
): EnforceAuthResult {
  const org = getOrgId(context, span);
  if (!org.success) return org;

  const decision = checkAccess(context, action, org.orgId);
  if (!decision.success) return decision;
  return access(context, org.orgId);
}

/** enforceProjectAuthz authorizes a project action, or skips authz, on the project the request names within the api key's bound org. */
function enforceProjectAuthz(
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
  action: ProjectAction | typeof __dangerouslySkipAuthz,
): EnforceAuthResult {
  const project = getProjectId(context, req, span);
  if (!project.success) return project;

  // A route that authorizes each call itself must still not open a project
  // where the user has no role.
  const { orgId, projectId } = result.scope;
  if (!projectId || !userCanReadProject(context, orgId, projectId)) {
    return notFoundError("Project not found or you don't have access to it");
  }
  return result;
  const org = getOrgId(context, span, project.projectId);
  if (!org.success) return org;

  const decision = checkAccess(context, action, org.orgId, project.projectId);
  if (!decision.success) return decision;
  return access(context, org.orgId, project.projectId);
}

/** userCanReadProject checks the user's own roles, the first policy set of an OAuth context, leaving the token's scopes aside. */
function userCanReadProject(
/** checkAccess decides the action on the target's org or project, allowing a skipped-authz route and 403ing a project action on a target without a project. */
function checkAccess(
  context: AuthorizationContext,
  action: ApiAction,
  orgId: string,
  projectId?: string,
): Decision {
  if (action === __dangerouslySkipAuthz) return { success: true };
  const tenant = OrganizationId(orgId);
  if (isOrgAction(action)) return authorize(context, tenant, action, tenant);
  if (!projectId) return missingProjectError();
  return authorize(context, tenant, action, ProjectId(projectId));
}

/** getOrgId resolves the api key's bound org, 404ing a named project that org does not own. */
function getOrgId(
  context: AuthorizationContext,
  span: Span,
  projectId?: string,
): ResolvedOrg | ErrorResult<ForbiddenError | LangfuseNotFoundError> {
  const orgId = getBoundOrgId(context);
  if (!orgId) return forbiddenError();
  if (projectId && !orgHasProject(context, orgId, projectId)) {
    return notFoundError("Project not found or you don't have access to it");
  }

  addUserToSpan({ orgId }, span);
  return { success: true, orgId };
}

/** orgHasProject reports whether the principal's organization orgId lists the project. */
function orgHasProject(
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
  if (!("organizations" in context.principal)) return false;
  return context.principal.organizations.some(
    (o) => o.orgId === orgId && o.projectIds.includes(projectId),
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

/** enforceProjectAuthz resolves, authorizes, and scopes a project-scoped api-key or OAuth request against its bound org; an organization key naming a project outside its org is told the project does not exist, as the route handlers do. */
  if (!orgId) return infrastructureError(`Missing bound org on credential`);
/** getProjectId resolves the target project from the bound key, path, headers or query string, if the request names one, and records it on the span. */
function getProjectId(
  context: AuthorizationContext,
  req: NextApiRequest,
  span: Span,
): ResolvedProject | ErrorResult<ForbiddenError | InvalidRequestError> {
  const boundProjectId = getBoundProjectId(context);
  const headerProjectIds = [getHeaderBasicAuthProjectId(req)];
  if (!boundProjectId) {
    headerProjectIds.push(getHeaderLangfuseProjectId(req)); // a bound key ignores the header
  }
  if (!equal(headerProjectIds)) {
    return invalidProjectError();
  }

  const inputProjectIds = [getUrlPathProjectId(req), ...headerProjectIds];
  const unauthorizedProjectId = inputProjectIds.find(
    (id) => !equal([boundProjectId, id]),
  );
  if (unauthorizedProjectId) {
    return unauthorizedProjectError(unauthorizedProjectId);
  }

  const projectId =
    boundProjectId ?? first(inputProjectIds) ?? getUrlQueryProjectId(req);
  if (projectId) {
    addUserToSpan({ projectId }, span);
    recordProjectIds(context, req, span, projectId);
  }
  return { success: true, projectId };
}

/** recordProjectIds tags the span with every project id the request carries, counts the request, and warns when one differs from the resolved project. */
function recordProjectIds(
  context: AuthorizationContext,
  req: NextApiRequest,
  span: Span,
  projectId: string,
): void {
  const sources = {
    api_key: getBoundProjectId(context),
    auth_header: getHeaderBasicAuthProjectId(req),
    project_header: getHeaderLangfuseProjectId(req),
    url_path: getUrlPathProjectId(req),
    url_query: getUrlQueryProjectId(req),
  };
  const incorrectSources = findIncorrectSources(sources, projectId);
  const matches = incorrectSources.length === 0;
  const projectIds = { ...sources, matches };

  setProjectIdAttributes(span, projectIds);
  recordProjectIdMatches(sources, projectId);
  if (matches) return;

  logger.warn("Public API project ids do not match", {
    project_id: projectIds,
    public_key: getPublicKey(context),
    path: getUrlPath(req),
  });
}

/** findIncorrectSources returns the sources naming a project other than the resolved one. */
function findIncorrectSources(
  sources: Record<string, string | undefined>,
  projectId: string,
): string[] {
  return Object.entries(sources)
    .filter(([, id]) => compareProjectId(id, projectId) === "mismatch")
    .map(([source]) => source);
}

/** recordProjectIdMatches counts whether each request source matches the resolved project, skipping the key's own project. */
function recordProjectIdMatches(
  sources: Record<string, string | undefined>,
  projectId: string,
): void {
  for (const [source, id] of Object.entries(sources)) {
    if (source === "api_key") continue;
    recordIncrement(projectIdStat, 1, {
      source,
      value: compareProjectId(id, projectId),
    });
  }
}

/** compareProjectId reports whether a source's project id matches the resolved project. */
function compareProjectId(
  id: string | undefined,
  projectId: string,
): ProjectIdMatch {
  if (!id) return "absent";
  if (id === projectId) return "match";
  return "mismatch";
}

/** setProjectIdAttributes tags the span with each defined project id attribute. */
function setProjectIdAttributes(
  span: Span,
  attributes: Record<string, string | boolean | undefined>,
): void {
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    span.setAttribute(`${projectIdStat}.${key}`, value);
  }
}

/** missingProjectError returns a 403 for a multi-project key that names no project. */
export function missingProjectError(): ErrorResult<ForbiddenError> {
  return forbiddenError(
    `Multi-project API keys require the '${projectIdHeader}' header to select a project`,
  );
}

/** invalidProjectError returns a 400 for a header and authorization header that disagree. */
function invalidProjectError(): ErrorResult<InvalidRequestError> {
  return invalidRequestError(
    `Project ids from the '${projectIdHeader}' header and authorization header disagree`,
  );
}

/** unauthorizedProjectError returns a 403 for a key naming a project it is not bound to. */
function unauthorizedProjectError(
  projectId: string,
): ErrorResult<ForbiddenError> {
  return forbiddenError(
    `The API Key is not authorized to access project '${projectId}'`,
  );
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
/** getBoundOrgId returns the org an api key is bound to. */
function getBoundOrgId(context: AuthorizationContext): string | undefined {
  if (!("boundResource" in context.principal)) return undefined;
  if (context.principal.kind !== "apiKey") return undefined;
  return context.principal.boundResource.orgId;
}

/** getBoundProjectId returns the project an api key is bound to, when it is project-scoped. */
function getBoundProjectId(context: AuthorizationContext): string | undefined {
  if (context.principal.kind !== "apiKey") return undefined;
  return context.principal.boundResource.projectId;
}

/** getPublicKey returns the authenticated API key's public key. */
function getPublicKey(context: AuthorizationContext): string | undefined {
  if (context.principal.kind !== "apiKey") return undefined;
  return context.principal.publicKey;
}

/** getUrlPath returns the request URL without its query string. */
function getUrlPath(req: NextApiRequest): string | undefined {
  return req.url?.split("?")[0];
}

/** getHeaderLangfuseProjectId returns the project the Langfuse project header names. */
function getHeaderLangfuseProjectId(req: NextApiRequest): string | undefined {
  return getHeaderValue(req, projectIdHeader);
}

/** getHeaderBasicAuthProjectId returns the Basic auth username as the target project unless it is a key. */
function getHeaderBasicAuthProjectId(req: NextApiRequest): string | undefined {
  const credential = parseAuthorizationHeader(req.headers.authorization);
  if (credential.kind !== "basic") return undefined;
  if (isApiKey(credential.publicKey)) return undefined;
  return credential.publicKey;
}

/** isApiKey reports whether a Basic auth username is a key rather than a project id, so a secret is never echoed back as one. */
function isApiKey(username: string): boolean {
  return (
    username.startsWith(publicKeyPrefix) || username.startsWith(secretKeyPrefix)
  );
}

/** getUrlProjectId returns the target project from the URL param. */
function getUrlProjectId(req: NextApiRequest): string | undefined {
  return typeof req.query.projectId === "string"
    ? req.query.projectId
    : undefined;
}

/** getUrlPathProjectId returns the URL projectId only when it is a path segment, ignoring a query-string projectId. */
function getUrlPathProjectId(req: NextApiRequest): string | undefined {
  const projectId = getUrlProjectId(req);
  if (!projectId || isQueryOnly(req.url, projectId)) return undefined;
  return projectId;
}

/** getUrlQueryProjectId returns the URL projectId only when it is in the query string alone. */
function getUrlQueryProjectId(req: NextApiRequest): string | undefined {
  const projectId = getUrlProjectId(req);
  if (!projectId || !isQueryOnly(req.url, projectId)) return undefined;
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
      orgId,
      projectId: projectId ?? null,
    }),
    ctx: withPrisma(context),
  };
}

/** @internal */
export const __test = {
  getOrgId,
  getProjectId,
};
