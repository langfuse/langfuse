import { hasProjectAccessByRole, type Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";

/** The user's role in a project, or null once they may no longer read it. */
export async function resolveUserProjectAccess(params: {
  userId: string;
  projectId: string;
  orgId: string;
  authorizedByAutomation: boolean;
}): Promise<{
  projectRole: Role;
  email: string | null;
  v4BetaEnabled: boolean;
} | null> {
  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, email: true, v4BetaEnabled: true },
  });

  if (!user) return null;

  const orgMembership = await prisma.organizationMembership.findFirst({
    where: { userId: params.userId, orgId: params.orgId },
  });

  if (!orgMembership) return null;

  const projectMembership = await prisma.projectMembership.findFirst({
    where: {
      userId: params.userId,
      projectId: params.projectId,
      orgMembershipId: orgMembership.id,
    },
  });

  const projectRole = projectMembership?.role ?? orgMembership.role;

  if (
    !params.authorizedByAutomation &&
    !hasProjectAccessByRole({ role: projectRole, scope: "project:read" })
  )
    return null;

  return {
    projectRole,
    email: user.email,
    v4BetaEnabled: user.v4BetaEnabled,
  };
}
