import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { handleCreateProject } from "@/src/ee/features/admin-api/server/projects/createProject";
import { type NextApiRequest, type NextApiResponse } from "next";
import { hasEntitlementBasedOnPlan } from "@langfuse/shared";
import {
  OAUTH_INVALID_TOKEN_CHALLENGE,
  presentsOAuthAccessToken,
} from "@/src/features/oauth/server/config";
  __dangerouslySkipAuthz,
  enforceAuth,
  type AccessResult,
} from "@/src/features/public-api/server/enforceAuth";
import { writeProjectError } from "@/src/features/public-api/server/writeError";
import { checkAccess, hasAccess } from "@/src/features/rbac/utils/checkAccess";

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
      const oauth = presentsOAuthAccessToken(req.headers.authorization);
      if (oauth && status === 401) {
        res.setHeader("WWW-Authenticate", OAUTH_INVALID_TOKEN_CHALLENGE);
      }
        message:
          status === 403 && !oauth ? projectKeyRequired : auth.error.message,
    const auth = await enforceAuth({ req, action: __dangerouslySkipAuthz });
    if (!auth.success) return writeProjectError(res, auth.error);
    if (auth.scope.projectId) {
      const access = checkAccess({
        ctx: auth.ctx,
        action: "project:read",
        projectId: auth.scope.projectId,
      });
      if (!access.success) return writeProjectError(res, access.error);
    }
    // project:read guarantees a project-scoped credential, so projectId is always set.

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
          id: { in: getProjectIds(auth) },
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

/** getProjectIds is the request's project, or every project of the key's organizations it may read. */
function getProjectIds({ ctx, scope }: AccessResult): string[] {
  if (scope.projectId) return [scope.projectId];
  if (!("organizations" in ctx.principal)) return [];
  return ctx.principal.organizations
    .flatMap((org) => org.projectIds)
    .filter((projectId) =>
      hasAccess({ ctx, action: "project:read", projectId }),
    );
}
