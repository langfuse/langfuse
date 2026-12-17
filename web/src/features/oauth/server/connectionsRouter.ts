import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  authenticatedProcedure,
  createTRPCRouter,
} from "@/src/server/api/trpc";

import { GATEWAY_SCOPE, offersWriteAccess } from "../scopes";
import { revokeGrant } from "./grants";

type Access = "read" | "write" | "gateway";

function accessOf(scopes: string[]): Access {
  if (scopes.includes(GATEWAY_SCOPE)) return "gateway";
  return offersWriteAccess(scopes) ? "write" : "read";
}

/**
 * Lists and revokes the signed-in user's own OAuth connections, across all
 * their organizations. A connection is part of the user's account, so nobody
 * else sees or revokes it here; leaving an organization ends its connections.
 */
export const oauthConnectionsRouter = createTRPCRouter({
  list: authenticatedProcedure.query(async ({ ctx }) => {
    const grants = await ctx.prisma.oAuthGrant.findMany({
      where: {
        expiresAt: { gt: new Date() },
        organizationMembership: { userId: ctx.session.user.id },
      },
      select: {
        id: true,
        scopes: true,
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
          select: { organization: { select: { id: true, name: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    return {
      connections: grants.map((grant) => ({
        id: grant.id,
        clientName: grant.client.name,
        clientHost:
          grant.client.registration === "CIMD"
            ? (URL.parse(grant.client.clientId)?.host ?? null)
            : null,
        verified:
          grant.client.registration === "ADMIN" && grant.client.isVerified,
        organization: grant.organizationMembership.organization,
        access: accessOf(grant.scopes),
        createdAt: grant.createdAt,
        lastUsedAt: grant.lastUsedAt,
      })),
    };
  }),

  revoke: authenticatedProcedure
    .input(z.object({ grantId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const grant = await ctx.prisma.oAuthGrant.findFirst({
        where: {
          id: input.grantId,
          organizationMembership: { userId: ctx.session.user.id },
        },
        select: { id: true },
      });
      if (!grant) throw new TRPCError({ code: "NOT_FOUND" });
      await revokeGrant(grant.id, { userId: ctx.session.user.id });
    }),
});
