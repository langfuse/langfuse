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
import { isOrgAction, type Action } from "@langfuse/shared/rbac";

import { checkAccess } from "@/src/features/rbac/utils/checkAccess";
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

/** Target is the org a request resolves to, narrowed to the project it names. */
type Target = { orgId: string; projectId?: string };

/** TargetResponse is target resolution's success outcome. */
type TargetResponse = Success & Target;

/** ResolvedOrg is org target resolution's success outcome. */
type ResolvedOrg = Success & Pick<Target, "orgId">;

/** ResolvedProject is project target resolution's success outcome, without a project when the request names none. */
type ResolvedProject = Success & Pick<Target, "projectId">;

/** ProjectIdMatch is how a request source's project id compares to the resolved project. */
type ProjectIdMatch = "match" | "mismatch" | "absent";

/** enforceAuth authenticates the request, resolves its target, and authorizes the action on it, or only resolves the target when the route skips authz. */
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
    if (context.principal.kind === "user") {
      return infrastructureError(`Unexpected principal on the public api`);
    }
    if (context.principal.kind === "apiKey") {
      const { apiKeyId, publicKey } = context.principal;
      addUserToSpan({ apiKeyId, publicKey }, span);
    }

    const target = await getTarget({ ctx: context, req, span });
    if (!target.success) return target;
    if (action === __dangerouslySkipAuthz) return access(context, target);

    const decision = checkTargetAccess(context, action, target);
    if (!decision.success) return decision;
    return access(context, target);
  });
}

/** checkTargetAccess decides the action on the target's org or project, 403ing a project action on a target without a project. */
function checkTargetAccess(
  ctx: AuthorizationContext,
  action: Action,
  { orgId, projectId }: Target,
): Decision | ErrorResult<UnauthorizedError> {
  if (isOrgAction(action)) return checkAccess({ ctx, action, orgId });
  if (!projectId) return missingProjectError();
  return checkAccess({ ctx, action, projectId });
}

/** getTarget resolves the project the request names, if any, and the org it belongs to. */
async function getTarget({
  ctx,
  req,
  span,
}: {
  ctx: AuthorizationContext;
  req: NextApiRequest;
  span: Span;
}): Promise<
  | TargetResponse
  | ErrorResult<
      | ForbiddenError
      | InvalidRequestError
      | LangfuseNotFoundError
      | InternalServerError
      | ServiceUnavailableError
    >
> {
  const project = getProjectId({ ctx, req, span });
  if (!project.success) return project;

  const org = await getOrgId({ ctx, span, projectId: project.projectId });
  if (!org.success) return org;

  return { ...project, ...org };
}

/** getOrgId resolves the request's org and records it on the span. */
async function getOrgId({
  ctx,
  span,
  projectId,
}: {
  ctx: AuthorizationContext;
  span: Span;
  projectId?: string;
}): Promise<
  | ResolvedOrg
  | ErrorResult<
      | ForbiddenError
      | LangfuseNotFoundError
      | InternalServerError
      | ServiceUnavailableError
    >
> {
  const org = await resolveOrgId(ctx, projectId);
  if (!org.success) return org;

  addUserToSpan({ orgId: org.orgId }, span);
  return org;
}

/** resolveOrgId reads an admin request's org from its project and an api key's from its binding. */
async function resolveOrgId(
  ctx: AuthorizationContext,
  projectId: string | undefined,
): Promise<
  | ResolvedOrg
  | ErrorResult<
      | ForbiddenError
      | LangfuseNotFoundError
      | InternalServerError
      | ServiceUnavailableError
    >
> {
  if (ctx.principal.kind === "admin") return getAdminOrgId(projectId);
  return getApiKeyOrgId(ctx, projectId);
}

/** getAdminOrgId resolves the org of the project an admin request must name. */
async function getAdminOrgId(
  projectId: string | undefined,
): Promise<
  | ResolvedOrg
  | ErrorResult<
      | ForbiddenError
      | LangfuseNotFoundError
      | InternalServerError
      | ServiceUnavailableError
    >
> {
  if (!projectId) return forbiddenError(`Missing '${projectIdHeader}' header`);
  return lookupProjectOrgId(projectId);
}

/** getApiKeyOrgId resolves the key's bound org, 404ing a named project that org does not own. */
function getApiKeyOrgId(
  ctx: AuthorizationContext,
  projectId: string | undefined,
): ResolvedOrg | ErrorResult<ForbiddenError | LangfuseNotFoundError> {
  const orgId = getBoundOrgId(ctx);
  if (!orgId) return forbiddenError();
  if (projectId && findProjectOrgId(ctx, projectId) !== orgId) {
    return notFoundError("Project not found or you don't have access to it");
  }
  return { success: true, orgId };
}

/** findProjectOrgId returns the principal's org that lists the project. */
function findProjectOrgId(
  ctx: AuthorizationContext,
  projectId: string,
): string | undefined {
  if (!("organizations" in ctx.principal)) return undefined;
  return ctx.principal.organizations.find((o) =>
    o.projectIds.includes(projectId),
  )?.orgId;
}

/** getProjectId resolves the target project from the bound key, path, headers or query string, if the request names one, and records it on the span. */
function getProjectId({
  ctx,
  req,
  span,
}: {
  ctx: AuthorizationContext;
  req: NextApiRequest;
  span: Span;
}): ResolvedProject | ErrorResult<ForbiddenError | InvalidRequestError> {
  const boundProjectId = getBoundProjectId(ctx);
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
    recordProjectIds(ctx, req, projectId, span);
  }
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
  { orgId, projectId }: Target,
): AccessResult {
  return {
    success: true,
    scope: toApiAccessScope(context.principal, {
      orgId,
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
