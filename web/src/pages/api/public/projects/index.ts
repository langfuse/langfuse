import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { handleCreateProject } from "@/src/ee/features/admin-api/server/projects/createProject";
import { type NextApiRequest, type NextApiResponse } from "next";
import {
  type ForbiddenError,
  type LangfuseNotFoundError,
  hasEntitlementBasedOnPlan,
} from "@langfuse/shared";
import {
  __dangerouslySkipAuthz,
  enforceAuth,
} from "@/src/features/public-api/server/enforceAuth";
import { writeProjectError } from "@/src/features/public-api/server/writeError";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import {
  notFoundError,
  type AuthorizationContext,
  type ErrorResult,
  type Success,
} from "@/src/features/auth/policy/types";
import { authorize } from "@/src/features/rbac/authorize";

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
    const auth = await enforceAuth({ req, action: __dangerouslySkipAuthz });
    if (!auth.success) {
      return res
        .status(auth.error.httpCode)
        .json({ message: auth.error.message });
    }
    const readable = readableProjectIds(auth.ctx, auth.scope.projectId);
    if (!readable.success) {
      return res
        .status(readable.error.httpCode)
        .json({ message: readable.error.message });
    }

    try {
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

/** readableProjectIds is the project a request names when the key may read it, else every project of the key's organizations it may read. */
function readableProjectIds(
  ctx: AuthorizationContext,
  projectId: string | null,
): ReadableProjectIds {
  if (projectId) return readSelectedProject(ctx, projectId);
  const projectIds = organizationProjectIds(ctx).filter(
    (id) => readProject(ctx, id).success,
  );
  return { success: true, projectIds };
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
