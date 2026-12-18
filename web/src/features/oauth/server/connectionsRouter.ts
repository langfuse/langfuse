import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  authenticatedProcedure,
  createTRPCRouter,
} from "@/src/server/api/trpc";

import { groupScopes, type PermissionGroup } from "../scopes";
import { revokeGrant } from "./grants";

function grantedLevel(group: PermissionGroup): "read" | "write" | "allow" {
  if (group.scopes.write) return "write";
  if (group.scopes.read) return "read";
  return "allow";
}

/** permissionsOf describes granted scopes per resource, in the consent page's order. */
function permissionsOf(scopes: string[]) {
  return groupScopes(scopes).map((group) => ({
    label: group.label,
    level: grantedLevel(group),
  }));
}

/**
 * Lists and revokes the signed-in user's own OAuth connections, across all
 * their organizations. A connection is one application in one organization;
 * each sign-in to it, from any machine, is a grant of its own. A connection is
 * part of the user's account, so nobody else sees or revokes it here; leaving
 * an organization ends its connections.
 */
export const oauthConnectionsRouter = createTRPCRouter({
  list: authenticatedProcedure.query(async ({ ctx }) => {
    const grants = await ctx.prisma.oAuthGrant.findMany({
      where: {
        expiresAt: { gt: new Date() },
        organizationMembership: { userId: ctx.session.user.id },
      },
      select: {
        scopes: true,
        createdAt: true,
        lastUsedAt: true,
        client: {
          select: { id: true, name: true, clientId: true, registration: true },
        },
        organizationMembership: {
          select: { organization: { select: { id: true, name: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });

    const connections = new Map<string, (typeof grants)[number][]>();
    for (const grant of grants) {
      const key = `${grant.client.id}:${grant.organizationMembership.organization.id}`;
      connections.set(key, [...(connections.get(key) ?? []), grant]);
    }

    return {
      connections: [...connections.entries()].map(([id, signIns]) => {
        const [{ client, organizationMembership }] = signIns as [
          (typeof grants)[number],
        ];
        const times = (pick: (g: (typeof grants)[number]) => Date) =>
          signIns.map((g) => pick(g).getTime());
        return {
          id,
          applicationId: client.id,
          clientName: client.name,
          clientHost:
            client.registration === "CIMD"
              ? (URL.parse(client.clientId)?.host ?? null)
              : null,
          verified: client.registration === "BUILT_IN",
          organization: organizationMembership.organization,
          permissions: permissionsOf([
            ...new Set(signIns.flatMap((g) => g.scopes)),
          ]),
          signIns: signIns.length,
          createdAt: new Date(Math.min(...times((g) => g.createdAt))),
          lastActiveAt: new Date(
            Math.max(...times((g) => g.lastUsedAt ?? g.createdAt)),
          ),
        };
      }),
    };
  }),

  /** revoke disconnects an application from an organization, ending every sign-in to it. */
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
      if (grants.length === 0) throw new TRPCError({ code: "NOT_FOUND" });
      for (const { id } of grants) {
        await revokeGrant(id, { userId: ctx.session.user.id });
      }
    }),
});
