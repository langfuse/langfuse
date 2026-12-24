import { MAX_GATEWAY_USER_GROUPS } from "@langfuse/shared";
import type { Prisma, PrismaClient, Role } from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

function toSearchFilter(searchQuery?: string) {
  return searchQuery
    ? ({
        contains: escapeSqlLikePattern(searchQuery),
        mode: "insensitive",
      } as const)
    : undefined;
}

/** Shared lookup queries for gateway-eligible organization users and groups. */
export class GatewayTeamRepository {
  constructor(
    private readonly prisma: PrismaClient | Prisma.TransactionClient,
  ) {}

  async searchGroups(params: {
    organizationId: string;
    searchQuery?: string;
    limit: number;
  }) {
    const search = toSearchFilter(params.searchQuery);
    const groups = await this.prisma.group.findMany({
      where: {
        orgId: params.organizationId,
        ...(search && { displayName: search }),
      },
      select: {
        id: true,
        displayName: true,
        _count: { select: { members: true } },
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: params.limit,
    });
    return groups.map((group) => ({
      id: group.id,
      name: group.displayName,
      memberCount: group._count.members,
    }));
  }

  async listUserGroups(params: { organizationId: string; userId: string }) {
    const memberships = await this.prisma.groupMembership.findMany({
      where: {
        group: { orgId: params.organizationId },
        organizationMembership: {
          orgId: params.organizationId,
          userId: params.userId,
        },
      },
      select: { group: { select: { id: true, displayName: true } } },
      orderBy: { groupId: "asc" },
      take: MAX_GATEWAY_USER_GROUPS,
    });
    return memberships.map(({ group }) => ({
      id: group.id,
      name: group.displayName,
    }));
  }

  async searchUsers(params: {
    organizationId: string;
    memberRoles: Role[];
    searchQuery?: string;
    limit: number;
  }) {
    const search = toSearchFilter(params.searchQuery);
    const memberships = await this.prisma.organizationMembership.findMany({
      where: {
        orgId: params.organizationId,
        role: { in: params.memberRoles },
        user: {
          email: { not: null },
          ...(search && { OR: [{ name: search }, { email: search }] }),
        },
      },
      select: {
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: [
        { user: { name: { sort: "asc", nulls: "last" } } },
        { userId: "asc" },
      ],
      take: params.limit,
    });
    return memberships.map(({ user }) => ({
      id: user.id,
      name: user.name,
      email: user.email,
    }));
  }
}
