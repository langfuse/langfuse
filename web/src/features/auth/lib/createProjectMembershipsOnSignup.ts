import { env } from "@/src/env.mjs";
import {
  prisma,
  Role,
  type MembershipInvitation,
  type Prisma,
} from "@langfuse/shared/src/db";
import {
  logger,
  getOrganizationPlanServerSide,
} from "@langfuse/shared/src/server";
import { ServerPosthog } from "@/src/features/posthog-analytics/ServerPosthog";
import { captureInvitationsAccepted } from "@/src/features/rbac/server/memberInviteEvents";
import {
  hasEntitlementBasedOnPlan,
  LangfuseNotFoundError,
  projectRoleAccessRights,
} from "@langfuse/shared";
import { getSfdcService } from "@/src/ee/features/sfdc-sync/server/sfdcService";
import { canCreateOrganizations } from "@/src/features/organizations/server/canCreateOrganizations";
import { provisionStarterOrganizationForNewUser } from "@/src/features/onboarding/server/onboardingService";
import { isGatewayEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { type SignupAttribution } from "@/src/features/auth/lib/signupAttribution";
import {
  findOrCreateOrgMembership,
  findOrCreateProjectMembership,
} from "@langfuse/shared/memberships";

const ORG_ROLE_RANK: Partial<Record<Role, number>> = {
  [Role.NONE]: 0,
  [Role.VIEWER]: 1,
  [Role.MEMBER]: 2,
  [Role.ADMIN]: 3,
  [Role.OWNER]: 4,
};

export async function createProjectMembershipsOnSignup(
  user: {
    id: string;
    email: string | null;
    name: string | null;
  },
  options?: SignupAttribution & {
    userWasJustCreated?: boolean;
  },
) {
  try {
    const isCloudDeployment = Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION);

    // no organization membership yet, e.g. on a pre-existing account's first
    // SSO sign-in; the first-sign-in setup below runs for it too
    const isNewUser = !(await prisma.organizationMembership.findFirst({
      where: { userId: user.id },
      select: { id: true },
    }));

    // SFDC lead upsert (never throws; no-op when SfdcService is not
    // configured).
    // Must run BEFORE processMembershipInvitations below so the lead exists
    // when setUserRole events fire for accepted invitations — which is also
    // why the invitation lookup for the lead source runs here, while the
    // invitations still exist.
    if (options?.userWasJustCreated || isNewUser) {
      const sfdcService = getSfdcService();
      if (sfdcService) {
        const dbUser = await prisma.user.findUnique({
          where: { id: user.id },
          select: { createdAt: true },
        });
        const hasPendingInvitation = user.email
          ? (await prisma.membershipInvitation.findFirst({
              where: { email: user.email.toLowerCase() },
              select: { id: true },
            })) !== null
          : false;
        await sfdcService.upsertUser({
          userId: user.id,
          email: user.email,
          name: user.name,
          createdAt: dbUser?.createdAt ?? new Date(),
          leadSource: hasPendingInvitation
            ? "Langfuse Cloud Invite"
            : "Langfuse Cloud Signup",
        });
      }
    }

    // Process invitations BEFORE demo/default org assignments so an explicit
    // invitation's role wins over default-org config, while still preserving
    // roles of memberships that existed before signup and using any configured
    // default org role as a floor for lower/NONE invited org roles.
    // Invites do not work for users without emails (some future SSO users).
    const defaultOrgIds = env.LANGFUSE_DEFAULT_ORG_ID ?? [];
    const defaultOrgRole = env.LANGFUSE_DEFAULT_ORG_ROLE ?? Role.VIEWER;
    const defaultOrgRoleByOrgId = new Map<string, Role>(
      defaultOrgIds.map((orgId) => [orgId, defaultOrgRole]),
    );
    const { joinedRealOrganizationViaInvitation, invitedOrgIds } = user.email
      ? await processMembershipInvitations(
          user.email,
          user.id,
          defaultOrgRoleByOrgId,
        )
      : {
          joinedRealOrganizationViaInvitation: false,
          invitedOrgIds: new Set<string>(),
        };

    // Langfuse Cloud: provide view-only access to the demo project, none access to the demo org
    const demoProject =
      env.NEXT_PUBLIC_DEMO_ORG_ID && env.NEXT_PUBLIC_DEMO_PROJECT_ID
        ? ((await prisma.project.findUnique({
            where: {
              orgId: env.NEXT_PUBLIC_DEMO_ORG_ID,
              id: env.NEXT_PUBLIC_DEMO_PROJECT_ID,
            },
          })) ?? undefined)
        : undefined;
    if (demoProject !== undefined) {
      await findOrCreateOrgMembership(prisma, {
        userId: user.id,
        orgId: demoProject.orgId,
        role: Role.VIEWER,
      });
    }

    // self-hosted: LANGFUSE_DEFAULT_ORG_ID (supports comma-separated list of org IDs)
    const defaultOrgs =
      defaultOrgIds.length > 0
        ? await prisma.organization.findMany({
            where: {
              id: { in: defaultOrgIds },
            },
          })
        : [];

    // Create org memberships for all default orgs, store mapping of orgId -> membership
    const orgMembershipMap = new Map<
      string,
      { id: string; orgId: string; userId: string; role: Role }
    >();
    for (const org of defaultOrgs) {
      const membership = await findOrCreateOrgMembership(prisma, {
        orgId: org.id,
        userId: user.id,
        role: defaultOrgRole,
      });
      orgMembershipMap.set(org.id, membership);
    }

    // self-hosted: LANGFUSE_DEFAULT_PROJECT_ID (supports comma-separated list of project IDs)
    const defaultProjectIds = env.LANGFUSE_DEFAULT_PROJECT_ID ?? [];
    const defaultProjects =
      defaultProjectIds.length > 0
        ? await prisma.project.findMany({
            where: {
              id: { in: defaultProjectIds },
            },
          })
        : [];

    // Project-level role assignments require the rbac-project-roles entitlement.
    // Without it, users inherit their org role for all projects, so we only need
    // to ensure org membership exists (handled above and in the fallback below).
    const hasProjectRolesEntitlement = hasEntitlementBasedOnPlan({
      plan: getOrganizationPlanServerSide(),
      entitlement: "rbac-project-roles",
    });

    const defaultProjectRole = env.LANGFUSE_DEFAULT_PROJECT_ROLE ?? Role.VIEWER;
    const defaultProjectRank = ORG_ROLE_RANK[defaultProjectRole];
    for (const project of defaultProjects) {
      const orgMembership =
        orgMembershipMap.get(project.orgId) ??
        (await findOrCreateOrgMembership(prisma, {
          orgId: project.orgId,
          userId: user.id,
          role: defaultProjectRole,
        }));
      orgMembershipMap.set(project.orgId, orgMembership);

      // Skip writing a lower default project override when an explicit
      // invitation already granted a higher org role on the project.
      const orgRank = ORG_ROLE_RANK[orgMembership.role];
      const invitedOrgRoleExceedsDefaultProject =
        invitedOrgIds.has(project.orgId) &&
        orgRank !== undefined &&
        defaultProjectRank !== undefined &&
        orgRank > defaultProjectRank;
      if (hasProjectRolesEntitlement && !invitedOrgRoleExceedsDefaultProject) {
        await findOrCreateProjectMembership(prisma, {
          orgId: project.orgId,
          userId: user.id,
          orgMembershipId: orgMembership.id,
          projectId: project.id,
          role: defaultProjectRole,
        });
      }
    }

    if (
      isCloudDeployment &&
      !joinedRealOrganizationViaInvitation &&
      !options?.businessPolicyRestricted &&
      canCreateOrganizations(user.email) &&
      (options?.userWasJustCreated || isNewUser)
    ) {
      const starterOrg = await provisionStarterOrganizationForNewUser({
        prisma,
        userId: user.id,
        userName: user.name,
      });

      if (starterOrg) {
        await getSfdcService()?.upsertOrg({
          orgId: starterOrg.organization.id,
          orgName: starterOrg.organization.name,
          createdAt: starterOrg.organization.createdAt,
          plan: "Hobby",
        });
        await getSfdcService()?.setUserRole({
          orgId: starterOrg.organization.id,
          userId: user.id,
          email: user.email,
          role: "OWNER",
        });
      }
    }

    if (
      (isCloudDeployment ||
        env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "events_only") &&
      (options?.userWasJustCreated || isNewUser)
    ) {
      const userRolloutState = await prisma.user.findUnique({
        where: { id: user.id },
        select: {
          v4BetaEnabled: true,
        },
      });

      if (userRolloutState && !userRolloutState.v4BetaEnabled) {
        await prisma.user.update({
          where: { id: user.id },
          data: { v4BetaEnabled: true },
        });
      }
    }

    // Linking a provider to an existing account never sends a second event.
    if (options?.userWasJustCreated && isProductionCloudRegion()) {
      try {
        const posthog = new ServerPosthog();
        posthog.capture({
          distinctId: user.id,
          event: "cloud_signup_complete",
          properties: {
            cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
            hasDemoAccess: demoProject !== undefined,
            hasDefaultOrg: defaultOrgs.length > 0,
            hasDefaultProject: defaultProjects.length > 0,
            provider: options?.provider,
            ...(options?.signupSource ?? {}),
            // ad-platform click ids (gclid, gbraid, wbraid, li_fat_id, rdt_cid,
            // twclid) for ad conversion attribution; only resolved ids are present
            ...(options?.adClickIds ?? {}),
          },
        });
        await posthog.shutdown();
      } catch {
        // analytics tracking failure is not critical, just fail
      }
    }
  } catch (e) {
    logger.error("Error assigning project access to new user", e);
  }
}

/**
 * Every production Cloud region, including ones added later. STAGING and DEV
 * keep test sign-ups out of conversion metrics; self-hosted has no region.
 * HIPAA's ServerPosthog is opted out via disable(), so its captures are no-ops.
 */
export function isProductionCloudRegion() {
  const region = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  return region !== undefined && !["STAGING", "DEV"].includes(region);
}

function resolveInvitedOrgRole(
  invitedRole: Role,
  defaultRole: Role | undefined,
): Role {
  if (!defaultRole) return invitedRole;
  const invitedRank = ORG_ROLE_RANK[invitedRole];
  const defaultRank = ORG_ROLE_RANK[defaultRole];
  if (invitedRank === undefined || defaultRank === undefined) {
    return invitedRole;
  }
  return defaultRank > invitedRank ? defaultRole : invitedRole;
}

async function processMembershipInvitations(
  email: string,
  userId: string,
  defaultOrgRoleByOrgId: Map<string, Role>,
) {
  const normalizedEmail = email.toLowerCase();
  const invitationsForUser = await prisma.membershipInvitation.findMany({
    where: {
      email: normalizedEmail,
    },
  });
  if (invitationsForUser.length === 0) {
    return {
      joinedRealOrganizationViaInvitation: false,
      invitedOrgIds: new Set<string>(),
    };
  }

  // Claim each invitation by deleting it inside the transaction before
  // creating its membership, so a concurrently revoked or already-accepted
  // invitation never grants access.
  const acceptedInvitations = await prisma.$transaction(async (tx) => {
    const claimed: MembershipInvitation[] = [];
    for (const invitation of invitationsForUser) {
      const deleted = await tx.membershipInvitation.deleteMany({
        where: {
          id: invitation.id,
          email: normalizedEmail,
        },
      });
      if (deleted.count === 0) continue;
      const effectiveRoles = await acceptInvitation(
        tx,
        invitation,
        userId,
        defaultOrgRoleByOrgId.get(invitation.orgId),
      );
      claimed.push({
        ...invitation,
        orgRole: effectiveRoles.orgRole,
        projectRole: effectiveRoles.projectRole,
      });
    }
    return claimed;
  });
  if (acceptedInvitations.length === 0) {
    return {
      joinedRealOrganizationViaInvitation: false,
      invitedOrgIds: new Set<string>(),
    };
  }

  const joinedRealOrganizationViaInvitation = acceptedInvitations.some(
    (invitation) => {
      if (invitation.orgId === env.NEXT_PUBLIC_DEMO_ORG_ID) return false;
      // Gateway-only members see no projects but belong in the inviting org,
      // where they create their AI Gateway keys, as long as it still has the
      // gateway enabled.
      if (
        invitation.orgRole === Role.AI_GATEWAY &&
        isGatewayEnabledForOrganization(invitation.orgId)
      ) {
        return true;
      }
      if (!invitation.projectId) return false;

      const projectRole = invitation.projectRole ?? invitation.orgRole;
      return projectRoleAccessRights[projectRole].includes("project:read");
    },
  );

  captureInvitationsAccepted(userId, acceptedInvitations);

  // SFDC: link the freshly-created lead to each org as an org-member.
  await Promise.all(
    acceptedInvitations.map((invitation) =>
      getSfdcService()?.setUserRole({
        orgId: invitation.orgId,
        userId,
        email,
        role: invitation.orgRole,
      }),
    ),
  );

  return {
    joinedRealOrganizationViaInvitation,
    invitedOrgIds: new Set(
      acceptedInvitations.map((invitation) => invitation.orgId),
    ),
  };
}

/** acceptInvitation creates an invitation's org and project memberships with their role assignments. */
async function acceptInvitation(
  tx: Prisma.TransactionClient,
  invitation: MembershipInvitation,
  userId: string,
  defaultOrgRole: Role | undefined,
) {
  // If the user already belongs to the org (e.g. SCIM or a previous signup),
  // preserve their existing org and effective project access without writing a
  // lower projectRole override or rolling back other invites.
  const existingOrgMembership = await tx.organizationMembership.findUnique({
    where: {
      orgId_userId: { orgId: invitation.orgId, userId },
    },
  });
  if (existingOrgMembership) {
    return { orgRole: existingOrgMembership.role, projectRole: null };
  }

  const orgMembership = await findOrCreateOrgMembership(tx, {
    userId,
    orgId: invitation.orgId,
    role: resolveInvitedOrgRole(invitation.orgRole, defaultOrgRole),
  });
  if (!invitation.projectId || !invitation.projectRole) {
    return { orgRole: orgMembership.role, projectRole: null };
  }
  try {
    const projectMembership = await findOrCreateProjectMembership(tx, {
      orgId: invitation.orgId,
      userId,
      orgMembershipId: orgMembership.id,
      projectId: invitation.projectId,
      role: invitation.projectRole,
    });
    return {
      orgRole: orgMembership.role,
      projectRole: projectMembership.role,
    };
  } catch (error) {
    // the project moved orgs after the invite
    if (error instanceof LangfuseNotFoundError) {
      return { orgRole: orgMembership.role, projectRole: null };
    }
    throw error;
  }
}
