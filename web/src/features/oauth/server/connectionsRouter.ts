import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  hasOrganizationAccess,
  throwIfNoOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

import { GATEWAY_SCOPE, offersWriteAccess } from "../scopes";
import { getGatewayResource } from "./config";
import { revokeGrant } from "./grants";

type Access = "read" | "write" | "gateway";

function accessOf(scopes: string[]): Access {
  if (scopes.includes(GATEWAY_SCOPE)) return "gateway";
  return offersWriteAccess(scopes) ? "write" : "read";
}

/**
 * Lists and revokes the OAuth connections of an organization. Members see and
 * revoke their own; whoever may manage members sees and revokes everyone's.
 */
export const oauthConnectionsRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ input, ctx }) => {
      const canManage = hasOrganizationAccess({
        session: ctx.session,
        organizationId: input.orgId,
        scope: "organizationMembers:CUD",
      });
      const grants = await ctx.prisma.oAuthGrant.findMany({
        where: {
          expiresAt: { gt: new Date() },
          organizationMembership: {
            orgId: input.orgId,
            ...(canManage ? {} : { userId: ctx.session.user.id }),
          },
        },
        select: {
          id: true,
          scopes: true,
          resources: true,
          createdAt: true,
          lastUsedAt: true,
          client: {
            select: {
              name: true,
              clientId: true,
              registration: true,
              isVerified: true,
            },
          },
          organizationMembership: {
            select: { user: { select: { id: true, name: true, email: true } } },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      });
      return {
        currentUserId: ctx.session.user.id,
        canManage,
        connections: grants.map((grant) => ({
          id: grant.id,
          clientName: grant.client.name,
          clientHost:
            grant.client.registration === "CIMD"
              ? (URL.parse(grant.client.clientId)?.host ?? null)
              : null,
          verified:
            grant.client.registration === "ADMIN" && grant.client.isVerified,
          user: grant.organizationMembership.user,
          access: accessOf(grant.scopes),
          api: grant.resources.includes(getGatewayResource())
            ? ("AI gateway" as const)
            : ("MCP" as const),
          createdAt: grant.createdAt,
          lastUsedAt: grant.lastUsedAt,
        })),
      };
    }),

  revoke: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string(), grantId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const grant = await ctx.prisma.oAuthGrant.findFirst({
        where: {
          id: input.grantId,
          organizationMembership: { orgId: input.orgId },
        },
        select: { organizationMembership: { select: { userId: true } } },
      });
      if (!grant) throw new TRPCError({ code: "NOT_FOUND" });
      if (grant.organizationMembership.userId !== ctx.session.user.id) {
        throwIfNoOrganizationAccess({
          session: ctx.session,
          organizationId: input.orgId,
          scope: "organizationMembers:CUD",
        });
      }
      await revokeGrant(input.grantId, { userId: ctx.session.user.id });
    }),
});
