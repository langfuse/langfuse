/* eslint-disable @repo/no-length-as-boolean */
/* oxlint-disable unicorn/throw-new-error -- baseline before rule enablement */
import {
  throwIfNoOrganizationAccess,
  hasOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  protectedOrganizationProcedure,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import {
  hasProjectAccessByRole,
  paginationZod,
  type Prisma,
  type PrismaClient,
  Role,
} from "@langfuse/shared";
import {
  escapeSqlLikePattern,
  formatAuthProviderName,
} from "@langfuse/shared/src/server";
import { groupRoleGrants } from "@langfuse/shared/rbac";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import {
  EMPTY_ORGANIZATION_FEATURE_PREVIEW_STATES,
  getOrganizationFeaturePreviewStatesByUserId,
  getUserFeaturePreviewManagementCapabilities,
} from "@/src/features/feature-flags/server/organizationFeatureFlags";

const GROUP_MEMBER_PREVIEW_SIZE = 5;

const orgLevelMemberQuery = z.object({
  orgId: z.string(),
  searchQuery: z.string().optional(),
  roles: z.array(z.enum(Role)).optional(),
  ...paginationZod,
});

const projectLevelMemberQuery = z.object({
  projectId: z.string(),
  searchQuery: z.string().optional(),
  roles: z.array(z.enum(Role)).optional(),
  ...paginationZod,
});

/**
 * In a project, a member's effective role is their project role if one is
 * set, otherwise their organization role.
 */
function roleFilter(
  roles: Role[],
  projectId: string | undefined,
): Prisma.OrganizationMembershipWhereInput {
  if (!projectId) return { role: { in: roles } };
  return {
    OR: [
      { ProjectMemberships: { some: { projectId, role: { in: roles } } } },
      {
        role: { in: roles },
        ProjectMemberships: { none: { projectId } },
      },
    ],
  };
}

async function getMembers(
  prisma: PrismaClient,
  query:
    | z.infer<typeof orgLevelMemberQuery>
    | (z.infer<typeof projectLevelMemberQuery> & { orgId: string }),
  showAllOrgMembers = true,
) {
  if (!query.orgId) throw Error("Org ID required to get members");

  const projectId = "projectId" in query ? query.projectId : undefined;
  const conditions: Prisma.OrganizationMembershipWhereInput[] = [];

  // restrict to only members with role in a project if projectId is set and showAllOrgMembers is false
  if (projectId && !showAllOrgMembers) {
    const rolesWithoutProjectRead = Object.values(Role).filter(
      (role) => !hasProjectAccessByRole({ role, scope: "project:read" }),
    );
    conditions.push({
      // either org level role or project level role
      OR: [
        {
          role: {
            notIn: rolesWithoutProjectRead,
          },
        },
        {
          ProjectMemberships: {
            some: {
              projectId,
              role: {
                notIn: rolesWithoutProjectRead,
              },
            },
          },
        },
        // or access through a group
        {
          groupMemberships: {
            some: {
              group: {
                roleAssignments: {
                  some: {
                    OR: [{ projectId: null }, { projectId }],
                    systemRole: { notIn: rolesWithoutProjectRead },
                  },
                },
              },
            },
          },
        },
      ],
    });
  }

  if (query.searchQuery) {
    conditions.push({
      user: {
        OR: [
          {
            name: {
              contains: escapeSqlLikePattern(query.searchQuery),
              mode: "insensitive",
            },
          },
          {
            email: {
              contains: escapeSqlLikePattern(query.searchQuery),
              mode: "insensitive",
            },
          },
        ],
      },
    });
  }

  if (query.roles?.length) {
    conditions.push(roleFilter(query.roles, projectId));
  }

  // Build common where clause to ensure consistency between findMany and count queries
  const whereClause: Prisma.OrganizationMembershipWhereInput = {
    orgId: query.orgId,
    AND: conditions,
  };

  const orgMemberships = await prisma.organizationMembership.findMany({
    where: whereClause,
    include: {
      user: {
        select: {
          image: true,
          id: true,
          name: true,
          email: true,
          accounts: {
            select: {
              provider: true,
            },
          },
        },
      },
      groupMemberships: {
        select: {
          group: {
            select: {
              id: true,
              displayName: true,
              source: true,
              _count: { select: { members: true } },
              members: {
                // Only a viewer of every organization member may see who is in a group.
                take: showAllOrgMembers ? GROUP_MEMBER_PREVIEW_SIZE : 0,
                orderBy: { createdAt: "asc" },
                select: {
                  organizationMembership: {
                    select: {
                      user: {
                        select: {
                          id: true,
                          name: true,
                          email: true,
                          image: true,
                        },
                      },
                    },
                  },
                },
              },
              roleAssignments: {
                where: {
                  OR: [
                    { projectId: null },
                    ...(projectId ? [{ projectId }] : []),
                  ],
                },
                select: { projectId: true, systemRole: true },
              },
            },
          },
        },
      },
    },
    orderBy: {
      user: {
        email: "asc",
      },
    },
    take: query.limit,
    skip: query.page * query.limit,
  });

  const [totalCount, orgOwnerCount] = await Promise.all([
    prisma.organizationMembership.count({
      where: whereClause,
    }),
    prisma.organizationMembership.count({
      where: {
        orgId: query.orgId,
        role: Role.OWNER,
      },
    }),
  ]);

  const projectMemberships =
    "projectId" in query
      ? await prisma.projectMembership.findMany({
          select: {
            userId: true,
            role: true,
          },
          where: {
            orgMembershipId: {
              in: orgMemberships.map((m) => m.id),
            },
            projectId: query.projectId,
          },
        })
      : [];

  return {
    memberships: orgMemberships.map(({ groupMemberships, ...om }) => ({
      ...om,
      groupRoles: groupRoleGrants(
        groupMemberships.map(({ group }) => group),
      ).map(({ group, projectId, role }) => ({
        groupId: group.id,
        groupName: group.displayName,
        groupSource: group.source,
        memberCount: group._count.members,
        memberPreview: showAllOrgMembers
          ? group.members.map(({ organizationMembership: { user } }) => ({
              userId: user.id,
              name: user.name,
              email: user.email,
              image: user.image,
            }))
          : [],
        role,
        level:
          projectId === null ? ("organization" as const) : ("project" as const),
      })),
      user: {
        ...om.user,
        accounts: om.user.accounts.map((account) => ({
          provider: formatAuthProviderName(account.provider),
        })),
      },
      projectRole: projectMemberships.find((pm) => pm.userId === om.userId)
        ?.role,
    })),
    totalCount,
    orgOwnerCount,
  };
}

export const allMembersRoutes = {
  allFromOrg: protectedOrganizationProcedure
    .input(orgLevelMemberQuery)
    .query(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organizationMembers:read",
      });
      const isDemoOrganization = env.NEXT_PUBLIC_DEMO_ORG_ID === input.orgId;
      const canManageFeaturePreviews =
        !isDemoOrganization &&
        hasOrganizationAccess({
          session: ctx.session,
          organizationId: input.orgId,
          scope: "organization:update",
        });
      const [result, organization] = await Promise.all([
        getMembers(ctx.prisma, input),
        canManageFeaturePreviews
          ? ctx.prisma.organization.findUnique({
              where: { id: input.orgId },
              select: { featureFlagOrgDefaults: true },
            })
          : Promise.resolve(null),
      ]);
      const userIds = result.memberships.map((membership) => membership.userId);
      const [featurePreviewsByUserId, managementByUserId] =
        canManageFeaturePreviews
          ? await Promise.all([
              getOrganizationFeaturePreviewStatesByUserId({
                prisma: ctx.prisma,
                userIds,
                organizationDefaults:
                  organization?.featureFlagOrgDefaults ?? [],
              }),
              getUserFeaturePreviewManagementCapabilities({
                prisma: ctx.prisma,
                actorUserId: ctx.session.user.id,
                targetUserIds: userIds,
                demoOrgId: env.NEXT_PUBLIC_DEMO_ORG_ID,
              }),
            ])
          : [new Map(), new Map()];

      return {
        ...result,
        memberships: result.memberships.map((membership) => ({
          ...membership,
          featurePreviews: canManageFeaturePreviews
            ? (featurePreviewsByUserId.get(membership.userId) ??
              EMPTY_ORGANIZATION_FEATURE_PREVIEW_STATES)
            : null,
          featurePreviewManagement: canManageFeaturePreviews
            ? (managementByUserId.get(membership.userId) ?? {
                allowed: false,
              })
            : null,
        })),
      };
    }),
  allFromProject: protectedProjectProcedure
    .input(projectLevelMemberQuery)
    .query(async ({ input, ctx }) => {
      const orgId = ctx.session.orgId;
      const orgAccess = hasOrganizationAccess({
        session: ctx.session,
        organizationId: orgId,
        scope: "organizationMembers:read",
      });

      const projectAccess = hasProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "projectMembers:read",
      });

      if (!orgAccess && !projectAccess) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You do not have the required access rights",
        });
      }

      return getMembers(
        ctx.prisma,
        {
          ...input,
          orgId,
        },
        orgAccess,
      );
    }),
};
