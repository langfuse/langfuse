import { env } from "@/src/env.mjs";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { authorize } from "@/src/features/rbac/authorize";
import {
  hasDashboardWidgetAccess,
  parseFlagsWithOrganizationDefaults,
} from "@/src/features/feature-flags/utils";
import type { ServerContext } from "@/src/features/mcp/types";

/** Resolve the Halo principal from its server-issued key, never model input. */
export async function getDashboardAuthoringUser(context: ServerContext) {
  if (!context.inAppAgent) return undefined;
  const projectId = context.projectId;
  if (!projectId) return undefined;
  const key = await prisma.apiKey.findFirst({
    where: {
      id: context.apiKeyId,
      projectId,
      isInAppAgentKey: true,
    },
    select: {
      createdByUser: {
        select: {
          id: true,
          email: true,
          featureFlags: true,
          v4BetaEnabled: true,
        },
      },
    },
  });
  const user = key?.createdByUser;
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
      role: true,
      organization: { select: { featureFlagOrgDefaults: true } },
    },
  });
  if (!membership) return undefined;
  if (
    !authorize(
      { policies: [await getPoliciesForUser(prisma, user.id)] },
      OrganizationId(context.orgId),
      "dashboards:CUD",
      ProjectId(projectId),
    ).success
  )
    return undefined;
  const featureFlags = parseFlagsWithOrganizationDefaults(
    user.featureFlags,
    membership.organization.featureFlagOrgDefaults,
    { v4BetaEnabled: user.v4BetaEnabled },
  );
  return hasDashboardWidgetAccess(
    { featureFlags },
    env.LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES === "true",
  )
    ? user
    : undefined;
}
