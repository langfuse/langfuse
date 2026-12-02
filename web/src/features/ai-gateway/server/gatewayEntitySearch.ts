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

/** Searches organization groups by display name with member counts. */
export async function searchGatewayGroups(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: {
    organizationId: string;
    searchQuery?: string;
    limit: number;
  },
) {
  const search = toSearchFilter(params.searchQuery);
  const groups = await prisma.group.findMany({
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

/** Searches organization members eligible for AI Gateway by name or email. */
export async function searchGatewayUsers(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: {
    organizationId: string;
    memberRoles: Role[];
    searchQuery?: string;
    limit: number;
  },
) {
  const search = toSearchFilter(params.searchQuery);
  const memberships = await prisma.organizationMembership.findMany({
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
