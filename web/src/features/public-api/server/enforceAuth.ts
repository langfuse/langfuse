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
  type ResourceId,
  type TenantId,
} from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { infrastructureError } from "@/src/features/auth/policy/infrastructureError";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { toApiAccessScope } from "@/src/features/public-api/server/toApiAccessScope";
import {
  forbiddenError,
  invalidRequestError,
  notFoundError,
  type AuthorizationContext,
  type Decision,
  type ErrorResult,
  type Principal,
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
};

/** ApiAction is the action a route authorizes at the connection, or the explicit opt-out. */
type ApiAction = Action | typeof __dangerouslySkipAuthz;

/** AccessResult is the seam's success outcome: the resolved ApiAccessScope and the context that authorized it. */
export type AccessResult = Success & {
  scope: ApiAccessScope;
  ctx: AuthorizationContext;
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

/** enforceAuth authenticates the request and authorizes the action for the given endpoint, or only resolves context when the route skips authz (combines authz and authn). */
export async function enforceAuth({
  req,
  action,
  allowInAppAgentKey,
  isAdminApiKeyAuthAllowed,
}: EnforceAuthParams): Promise<EnforceAuthResult> {
  return instrumentAsync({ name: "api-auth-enforce" }, async (span) => {
    span.setAttribute("langfuse.authz.action", action);
    const auth = await authenticator.authenticate({
      headers: req.headers,
      allowInAppAgentKey: allowInAppAgentKey,
      isAdminApiKeyAuthAllowed: isAdminApiKeyAuthAllowed,
    });
    if (!auth.success) return auth;

    const { context } = auth;
    switch (context.principal.kind) {
      case "admin":
        return enforceAdminAuthz(context, req, action, span);
      case "apiKey":
        return enforceApiKeyAuthz(context, req, action, span);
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
  const projectId = getHeaderLangfuseProjectId(req);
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
  if (action === __dangerouslySkipAuthz) {
    return skipAuthorization(context, req, span);
  }
  if (isOrgAction(action)) return enforceOrgAuthz(context, action, span);
  return enforceProjectAuthz(context, req, action, span);
}

/** skipAuthorization scopes a route that authorizes each call itself to the project the request names, or to the key's organization when it names none. */
function skipAuthorization(
  context: AuthorizationContext,
  req: NextApiRequest,
  span: Span,
): EnforceAuthResult {
  const project = getProjectId(context, req);
  if (!project.success) return project;
  if (!project.projectId) return accessOrganization(context, span);

  const owner = getOwningOrgId(context, req, project.projectId, span);
  if (!owner.success) return owner;

  return access(context, owner.orgId, project.projectId);
}

/** accessOrganization scopes the request to the key's bound organization. */
function accessOrganization(
  context: AuthorizationContext,
  span: Span,
): EnforceAuthResult {
  const org = getOrgId(context);
  if (!org.success) return org;
  addUserToSpan({ orgId: org.orgId }, span);

  return access(context, org.orgId);
}

/** enforceOrgAuthz resolves, authorizes, and scopes an organization-scoped api-key request. */
function enforceOrgAuthz(
  context: AuthorizationContext,
  action: Action,
  span: Span,
): EnforceAuthResult {
  const org = getOrgId(context);
  if (!org.success) return org;
  addUserToSpan({ orgId: org.orgId }, span);

  const decision = authorize(
    context,
    OrganizationId(org.orgId),
    action,
    OrganizationId(org.orgId),
  );
  if (!decision.success) return decision;

  return access(context, org.orgId);
}

/** ownsProject reports whether the project belongs to one of the key's organizations. */
const ownsProject = (principal: Principal, projectId: string) =>
  "organizations" in principal &&
  principal.organizations.some((o) => o.projectIds.includes(projectId));

/** enforceProjectAuthz resolves, authorizes, and scopes a project-scoped api-key request against its bound org; an organization key naming a project outside its org is told the project does not exist, as the route handlers do. */
function enforceProjectAuthz(
  context: AuthorizationContext,
  req: NextApiRequest,
  action: Action,
  span: Span,
): EnforceAuthResult {
  const project = getProjectId(context, req);
  if (!project.success) return project;
  if (!project.projectId) return missingProjectError();

  const owner = getOwningOrgId(context, req, project.projectId, span);
  if (!owner.success) return owner;

  const decision = authorize(
    context,
    OrganizationId(owner.orgId),
    action,
    ProjectId(project.projectId),
  );
  if (!decision.success) return decision;

  return access(context, owner.orgId, project.projectId);
}

/** getOwningOrgId records the request's project ids and resolves the key's bound org, 404ing a project none of the key's organizations owns. */
function getOwningOrgId(
  context: AuthorizationContext,
  req: NextApiRequest,
  projectId: string,
  span: Span,
):
  | ResolvedOrg
  | ErrorResult<
      LangfuseNotFoundError | ServiceUnavailableError | InternalServerError
    > {
  addUserToSpan({ projectId }, span);
  recordProjectIds(context, req, projectId, span);

  if (!ownsProject(context.principal, projectId)) {
    return notFoundError("Project not found or you don't have access to it");
  }

  const orgId = getBoundOrgId(context);
  if (!orgId) return infrastructureError(`Missing bound org on api-key`);
  addUserToSpan({ orgId }, span);

  return { success: true, orgId };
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

/** getOrgId resolves the target org from the key's bound org. */
function getOrgId(
  context: AuthorizationContext,
): ResolvedOrg | ErrorResult<ForbiddenError> {
  const orgId = getBoundOrgId(context);
  if (!orgId) return forbiddenError();

  return { success: true, orgId };
}

/** getProjectId resolves the target project from the bound key, path, headers or query string, if the request names one. */
function getProjectId(
  context: AuthorizationContext,
  req: NextApiRequest,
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
  return { success: true, projectId };
}

/** recordProjectIds tags the span with every project id the request carries, counts the request, and warns when one differs from the resolved project. */
function recordProjectIds(
  context: AuthorizationContext,
  req: NextApiRequest,
  projectId: string,
  span: Span,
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

/** getBoundOrgId returns the org an api key is bound to. */
function getBoundOrgId(context: AuthorizationContext): string | undefined {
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
