import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { authorize } from "@/src/features/rbac/authorize";
import type { ServerContext } from "@/src/features/mcp/types";

/** Resolve the Halo principal from the authenticated credential context. */
export async function getDashboardUser(
  context: ServerContext,
  action: "dashboards:read" | "dashboards:CUD" = "dashboards:CUD",
) {
  if (!context.inAppAgent) return undefined;
  const agent = context.inAppAgent;
  if (agent.permissions === "automation" && action !== "dashboards:read") {
    return undefined;
  }
  const user =
    agent.permissions === "automation"
      ? agent.owner
      : (
          await prisma.apiKey.findFirst({
            where: {
              id: context.apiKeyId,
              projectId: context.projectId,
              isInAppAgentKey: true,
            },
            select: {
              createdByUser: {
                select: {
                  id: true,
                  v4BetaEnabled: true,
                },
              },
            },
          })
        )?.createdByUser;
  if (!user) return undefined;
  const membership = await prisma.organizationMembership.findFirst({
    where: {
      orgId: context.orgId,
      userId: user.id,
      organization: {
        projects: { some: { id: context.projectId, deletedAt: null } },
      },
    },
    select: {
      id: true,
    },
  });
  if (!membership) return undefined;
  if (
    !authorize(
      { policies: [await getPoliciesForUser(prisma, user.id)] },
      OrganizationId(context.orgId),
      action,
      ProjectId(context.projectId),
    ).success
  )
    return undefined;
  return user;
}
