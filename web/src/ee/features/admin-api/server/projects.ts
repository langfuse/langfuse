import { type NextApiRequest, type NextApiResponse } from "next";
import { prisma } from "@langfuse/shared/src/db";

import { hasAccess } from "@/src/features/rbac/utils/checkAccess";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

// GET - Retrieve all projects in an organization
export async function handleGetProjects(
  req: NextApiRequest,
  res: NextApiResponse,
  orgId: string,
  ctx: AuthorizationContext,
) {
  const projects = await prisma.project.findMany({
    where: {
      orgId,
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      metadata: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return res.status(200).json({
    projects: projects
      .filter((project) =>
        hasAccess({ ctx, action: "project:read", projectId: project.id }),
      )
      .map((project) => ({
        id: project.id,
        name: project.name,
        metadata: project.metadata,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      })),
  });
}
