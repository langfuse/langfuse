import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { handleCreateProject } from "@/src/ee/features/admin-api/server/projects/createProject";
import { type NextApiRequest, type NextApiResponse } from "next";
import {
  type BaseError,
  type ForbiddenError,
  type InvalidRequestError,
  type LangfuseNotFoundError,
  hasEntitlementBasedOnPlan,
  publicKeyPrefix,
  secretKeyPrefix,
} from "@langfuse/shared";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { writeProjectError } from "@/src/features/public-api/server/writeError";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import {
  forbiddenError,
  invalidRequestError,
  notFoundError,
  type AuthorizationContext,
  type ErrorResult,
  type Success,
} from "@/src/features/auth/policy/types";
import { authorize } from "@/src/features/rbac/authorize";

/** projectIdHeader names the project an organization key selects. */
const projectIdHeader = "langfuse-project-id";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  await runMiddleware(req, res, cors);

  if (req.method !== "GET" && req.method !== "POST") {
    logger.error(
      `Method not allowed for ${req.method} on /api/public/projects`,
    );
    return res.status(405).json({ message: "Method not allowed" });
  }

  if (req.method === "GET") {
    try {
      const auth = await authenticator.authenticate({ headers: req.headers });
      if (!auth.success) return writeAuthError(res, auth.error);
      const readable = readableProjectIds(auth.context, req);
      if (!readable.success) return writeAuthError(res, readable.error);

      // Do not apply rate limits as it can break applications on lower tier plans when using auth_check in prod

      const projects = await prisma.project.findMany({
        select: {
          id: true,
          name: true,
          retentionDays: true,
          metadata: true,
          organization: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        where: {
          id: { in: readable.projectIds },
          deletedAt: null,
        },
      });

      return res.status(200).json({
        data: projects.map((project) => ({
          id: project.id,
          name: project.name,
          organization: {
            id: project.organization.id,
            name: project.organization.name,
          },
          metadata: project.metadata ?? {},
          ...(project.retentionDays // Do not add if null or 0
            ? { retentionDays: project.retentionDays }
            : {}),
        })),
      });
    } catch (error) {
      logger.error(error);
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  if (req.method === "POST") {
    const authCheck = await enforceAuth({
      req,
      action: "projects:create",
    });
    if (!authCheck.success) {
      return writeProjectError(res, authCheck.error);
    }

    if (
      !hasEntitlementBasedOnPlan({
        plan: authCheck.scope.plan,
        entitlement: "admin-api",
      })
    ) {
      return res.status(403).json({
        error: "This feature is not available on your current plan.",
      });
    }

    return handleCreateProject(req, res, authCheck.scope);
  }
}

/** writeAuthError writes an authentication or authorization failure, hiding the detail of a server error. */
function writeAuthError(res: NextApiResponse, error: BaseError) {
  if (error.httpCode < 500) {
    return res.status(error.httpCode).json({ message: error.message });
  }
  logger.error("Public API authentication failed", { error: error.message });
  return res.status(error.httpCode).json({ message: "Internal server error" });
}

/** readableProjectIds lists the projects a request may read, or the error refusing it. */
function readableProjectIds(
  ctx: AuthorizationContext,
  req: NextApiRequest,
): ReadableProjectIds {
  const selected = selectedProjectId(ctx, req);
  if (!selected.success) return selected;
  if (selected.projectId) return readSelectedProject(ctx, selected.projectId);
  const projectIds = organizationProjectIds(ctx).filter(
    (projectId) => readProject(ctx, projectId).success,
  );
  return { success: true, projectIds };
}

/** selectedProjectId is the project a request is limited to, if any. */
function selectedProjectId(
  ctx: AuthorizationContext,
  req: NextApiRequest,
): SelectedProjectId {
  const bound = boundProjectId(ctx);
  if (bound) return boundKeyProjectId(ctx, bound, req);
  return namedProjectId(ctx, req);
}

/** boundKeyProjectId limits a bound key to its project, ignoring the header but refusing a Basic auth username naming another. */
function boundKeyProjectId(
  ctx: AuthorizationContext,
  bound: string,
  req: NextApiRequest,
): SelectedProjectId {
  const username = basicAuthProjectId(ctx, req);
  if (username && username !== bound) {
    return forbiddenError(
      `The API Key is not authorized to access project '${username}'`,
    );
  }
  return { success: true, projectId: bound };
}

/** boundProjectId is the project an API key is bound to, if any. */
function boundProjectId(ctx: AuthorizationContext): string | undefined {
  if (ctx.principal.kind !== "apiKey") return undefined;
  return ctx.principal.boundResource.projectId;
}

/** namedProjectId reads the project a key without one names in its header or Basic auth username, refusing the two when they disagree. */
function namedProjectId(
  ctx: AuthorizationContext,
  req: NextApiRequest,
): SelectedProjectId {
  const header = headerProjectId(req);
  const username = basicAuthProjectId(ctx, req);
  if (header && username && header !== username) {
    return invalidRequestError(
      `Project ids from the '${projectIdHeader}' header and authorization header disagree`,
    );
  }
  return { success: true, projectId: header ?? username };
}

/** headerProjectId reads the project named in the project id header or its x- alias, treating a blank header as absent. */
function headerProjectId(req: NextApiRequest): string | undefined {
  const header = firstValue(
    req.headers[`x-${projectIdHeader}`] ?? req.headers[projectIdHeader],
  );
  if (!header) return undefined;
  return header;
}

/** basicAuthProjectId reads a project id sent as the Basic auth username, skipping a key's own public key. */
function basicAuthProjectId(
  ctx: AuthorizationContext,
  req: NextApiRequest,
): string | undefined {
  const credential = parseAuthorizationHeader(req.headers.authorization);
  if (credential.kind !== "basic" || isApiKey(credential.publicKey)) {
    return undefined;
  }
  if (isOwnPublicKey(ctx, credential.publicKey)) return undefined;
  return credential.publicKey;
}

/** isOwnPublicKey reports whether a Basic auth username is the authenticated key's own public key, which may predate the pk-lf- prefix. */
function isOwnPublicKey(ctx: AuthorizationContext, username: string): boolean {
  if (ctx.principal.kind !== "apiKey") return false;
  return ctx.principal.publicKey === username;
}

/** firstValue normalizes a repeated header to its first value. */
function firstValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

/** isApiKey reports whether a Basic auth username is a key rather than a project id. */
function isApiKey(username: string): boolean {
  return (
    username.startsWith(publicKeyPrefix) || username.startsWith(secretKeyPrefix)
  );
}

/** readSelectedProject limits the result to the selected project when the key may read it. */
function readSelectedProject(
  ctx: AuthorizationContext,
  projectId: string,
): ReadableProjectIds {
  const decision = readProject(ctx, projectId);
  if (!decision.success) return decision;
  return { success: true, projectIds: [projectId] };
}

/** organizationProjectIds lists every project of the key's organizations. */
function organizationProjectIds(ctx: AuthorizationContext): string[] {
  if (!("organizations" in ctx.principal)) return [];
  return ctx.principal.organizations.flatMap((org) => org.projectIds);
}

/** readProject authorizes project:read on a project, 404ing when none of the key's organizations owns it. */
function readProject(
  ctx: AuthorizationContext,
  projectId: string,
): Success | ErrorResult<ForbiddenError | LangfuseNotFoundError> {
  const orgId = owningOrgId(ctx, projectId);
  if (!orgId) {
    return notFoundError("Project not found or you don't have access to it");
  }
  return authorize(
    ctx,
    OrganizationId(orgId),
    "project:read",
    ProjectId(projectId),
  );
}

/** owningOrgId is the organization of the key that owns projectId, if any. */
function owningOrgId(
  ctx: AuthorizationContext,
  projectId: string,
): string | undefined {
  if (!("organizations" in ctx.principal)) return undefined;
  return ctx.principal.organizations.find((org) =>
    org.projectIds.includes(projectId),
  )?.orgId;
}

/** ReadableProjectIds is the projects a request may read, or the error refusing it. */
type ReadableProjectIds =
  | (Success & { projectIds: string[] })
  | ErrorResult<ForbiddenError | LangfuseNotFoundError>;

/** SelectedProjectId is the project a request is limited to, if any, or the error refusing it. */
type SelectedProjectId =
  | (Success & { projectId: string | undefined })
  | ErrorResult<ForbiddenError | InvalidRequestError>;
