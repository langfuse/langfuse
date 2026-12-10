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
  const projectId = context.projectId;
  if (!projectId) return undefined;
  const agent = context.inAppAgent;
  if (agent.permissions === "automation" && action !== "dashboards:read") {
    return undefined;
  }
  const user = await findAgentUser(agent, context.apiKeyId, projectId);
  if (!user) return undefined;
  const membership = await prisma.organizationMembership.findFirst({
    where: {
      orgId: context.orgId,
      userId: user.id,
      organization: {
        projects: { some: { id: projectId, deletedAt: null } },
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
      ProjectId(projectId),
    ).success
  )
    return undefined;
  return user;
}

/** findAgentUser returns the automation's owner, or the user who created the in-app agent key. */
async function findAgentUser(
  agent: NonNullable<ServerContext["inAppAgent"]>,
  apiKeyId: ServerContext["apiKeyId"],
  projectId: string,
) {
  if (agent.permissions === "automation") return agent.owner;
  const key = await prisma.apiKey.findFirst({
    where: {
      id: apiKeyId,
      projectId,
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
  });
  return key?.createdByUser;
}
