import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { handleCreateProject } from "@/src/ee/features/admin-api/server/projects/createProject";
import { type NextApiRequest, type NextApiResponse } from "next";
import {
  type BaseError,
  type ForbiddenError,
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
  const projectIds = candidateProjectIds(ctx, selected.projectId).filter(
    (projectId) => canReadProject(ctx, projectId),
  );
  if (selected.projectId && projectIds.length === 0) {
    return notFoundError("Project not found or you don't have access to it");
  }
  return { success: true, projectIds };
}

/** selectedProjectId is the project a request is limited to, refusing a bound key that names another. */
function selectedProjectId(
  ctx: AuthorizationContext,
  req: NextApiRequest,
): SelectedProjectId {
  const bound = boundProjectId(ctx);
  const named = namedProjectId(req);
  if (bound && named && named !== bound) {
    return forbiddenError(
      `The API Key is not authorized to access project '${named}'`,
    );
  }
  return { success: true, projectId: bound ?? named };
}

/** boundProjectId is the project an API key is bound to, if any. */
function boundProjectId(ctx: AuthorizationContext): string | undefined {
  if (ctx.principal.kind !== "apiKey") return undefined;
  return ctx.principal.boundResource.projectId;
}

/** namedProjectId reads the project a request names in its header or Basic auth username. */
function namedProjectId(req: NextApiRequest): string | undefined {
  const header = req.headers[projectIdHeader];
  if (typeof header === "string" && header) return header;
  const credential = parseAuthorizationHeader(req.headers.authorization);
  if (credential.kind !== "basic" || isApiKey(credential.publicKey)) {
    return undefined;
  }
  return credential.publicKey;
}

/** isApiKey reports whether a Basic auth username is a key rather than a project id. */
function isApiKey(username: string): boolean {
  return (
    username.startsWith(publicKeyPrefix) || username.startsWith(secretKeyPrefix)
  );
}

/** candidateProjectIds lists the selected project, else every project of the key's organizations. */
function candidateProjectIds(
  ctx: AuthorizationContext,
  selected: string | undefined,
): string[] {
  if (selected) return [selected];
  if (!("organizations" in ctx.principal)) return [];
  return ctx.principal.organizations.flatMap((org) => org.projectIds);
}

/** canReadProject reports whether ctx holds project:read on a project of its organizations. */
function canReadProject(ctx: AuthorizationContext, projectId: string): boolean {
  if (!("organizations" in ctx.principal)) return false;
  const org = ctx.principal.organizations.find((candidate) =>
    candidate.projectIds.includes(projectId),
  );
  if (!org) return false;
  return authorize(
    ctx,
    OrganizationId(org.orgId),
    "project:read",
    ProjectId(projectId),
  ).success;
}

/** ReadableProjectIds is the projects a request may read, or the error refusing it. */
type ReadableProjectIds =
  | (Success & { projectIds: string[] })
  | ErrorResult<ForbiddenError | LangfuseNotFoundError>;

/** SelectedProjectId is the project a request is limited to, if any, or the error refusing it. */
type SelectedProjectId =
  | (Success & { projectId: string | undefined })
  | ErrorResult<ForbiddenError>;
