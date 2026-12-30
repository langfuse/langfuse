import { LangfuseNotFoundError } from "@langfuse/shared";
import { type Prisma } from "@langfuse/shared/src/db";
import { z } from "zod";

import {
  authenticatedProcedure,
  createTRPCRouter,
} from "@/src/server/api/trpc";

import { revokeGrant } from "./storage";

const signInSelect = {
  scopes: true,
  createdAt: true,
  lastUsedAt: true,
  client: {
    select: { id: true, name: true, clientId: true, registration: true },
  },
  organizationMembership: {
    select: { organization: { select: { id: true, name: true } } },
  },
} satisfies Prisma.OAuthGrantSelect;

type SignIn = Prisma.OAuthGrantGetPayload<{ select: typeof signInSelect }>;

/** toApplication describes one application in one organization from the sign-ins to it. */
function toApplication(id: string, signIns: SignIn[]) {
  const { client, organizationMembership } = signIns[0];
  return {
    id,
    applicationId: client.id,
    clientName: client.name,
    clientHost:
      client.registration === "CIMD" ? new URL(client.clientId).host : null,
    organization: organizationMembership.organization,
    scopes: [...new Set(signIns.flatMap((g) => g.scopes))].sort(),
    createdAt: new Date(Math.min(...signIns.map((g) => g.createdAt.getTime()))),
    lastActiveAt: new Date(
      Math.max(...signIns.map((g) => (g.lastUsedAt ?? g.createdAt).getTime())),
    ),
  };
}

/**
 * Lists and revokes the applications the signed-in user authorized with OAuth,
 * across all their organizations. An authorized application is one
 * application in one organization; each sign-in to it, from any machine, is a
 * grant of its own. It is listed while a sign-in has a token the application
 * can still use. It is part of the user's account, so nobody else sees or
 * revokes it here; leaving an organization ends its authorizations.
 */
export const authorizedApplicationsRouter = createTRPCRouter({
  list: authenticatedProcedure.query(async ({ ctx }) => {
    const now = new Date();
    const grants = await ctx.prisma.oAuthGrant.findMany({
      where: {
        expiresAt: { gt: now },
        tokens: { some: { expiresAt: { gt: now }, consumedAt: null } },
        organizationMembership: { userId: ctx.session.user.id },
      },
      select: signInSelect,
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    const applications = Map.groupBy(
      grants,
      (g) => `${g.client.id}:${g.organizationMembership.organization.id}`,
    );
    return {
      applications: [...applications].map(([id, signIns]) =>
        toApplication(id, signIns),
      ),
    };
  }),

  /** revoke ends an application's access to one organization, ending every sign-in to it there. */
  revoke: authenticatedProcedure
    .input(z.object({ applicationId: z.string(), organizationId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const grants = await ctx.prisma.oAuthGrant.findMany({
        where: {
          clientId: input.applicationId,
          organizationMembership: {
            userId: ctx.session.user.id,
            orgId: input.organizationId,
          },
        },
        select: { id: true },
      });
      if (grants.length === 0) {
        throw new LangfuseNotFoundError(
          "No authorization found for this application in this organization",
        );
      }
      for (const { id } of grants) {
        await revokeGrant(id, { userId: ctx.session.user.id });
      }
    }),
});
