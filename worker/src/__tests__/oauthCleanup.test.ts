import { randomUUID } from "crypto";
import { describe, expect, it } from "vitest";

import { Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import {
  deleteExpiredOAuthRows,
  OAuthCleaner,
} from "../features/oauth-cleanup";

const MINUTE = 60 * 1000;
const past = () => new Date(Date.now() - MINUTE);
const future = () => new Date(Date.now() + MINUTE);

/** connection creates a grant for a new member, with the given expiry. */
async function connection(expiresAt: Date) {
  const { orgId } = await createOrgProjectAndApiKey();
  const user = await prisma.user.create({
    data: { email: `oauth-cleanup-${randomUUID()}@example.com` },
  });
  await createOrgMembership(prisma, {
    orgId,
    userId: user.id,
    role: Role.MEMBER,
  });
  const membership = await prisma.organizationMembership.findUniqueOrThrow({
    where: { orgId_userId: { orgId, userId: user.id } },
  });
  const client = await prisma.oAuthClient.create({
    data: {
      clientId: `https://client.example/${randomUUID()}/client.json`,
      registration: "CIMD",
      name: "Example client",
    },
  });
  return prisma.oAuthGrant.create({
    data: {
      id: randomUUID(),
      clientId: client.id,
      orgMembershipId: membership.id,
      scopes: ["traces:read"],
      resources: [],
      payload: {},
      expiresAt,
    },
  });
}

const token = (
  grantId: string,
  type: "ACCESS" | "REFRESH",
  expiresAt: Date,
  consumedAt: Date | null = null,
) =>
  prisma.oAuthToken.create({
    data: {
      id: randomUUID(),
      type,
      grantId,
      scopes: ["traces:read"],
      payload: {},
      expiresAt,
      consumedAt,
    },
  });

const flowState = (expiresAt: Date) =>
  prisma.oAuthFlowState.create({
    data: { kind: "Interaction", id: randomUUID(), payload: {}, expiresAt },
  });

describe("OAuth cleanup", () => {
  it("deletes tokens, grants and flow state once expired, whatever the database's timezone, and keeps the rest, including used refresh tokens that have not expired", async () => {
    // A connection whose client never came back: one expired token.
    const live = await connection(future());
    const expiredAccess = await token(live.id, "ACCESS", past());
    const liveAccess = await token(live.id, "ACCESS", future());
    // Kept to detect a replay until it expires.
    const usedRefresh = await token(live.id, "REFRESH", future(), past());

    const expiredGrant = await connection(past());
    const tokenOfExpiredGrant = await token(
      expiredGrant.id,
      "REFRESH",
      future(),
    );

    const expiredFlow = await flowState(past());
    const liveFlow = await flowState(future());

    // Expiry is stored in UTC; a session 14 hours ahead must not shift it.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`;
      await deleteExpiredOAuthRows(new Date(), tx);
    });

    const tokenIds = (
      await prisma.oAuthToken.findMany({
        where: {
          id: {
            in: [
              expiredAccess.id,
              liveAccess.id,
              usedRefresh.id,
              tokenOfExpiredGrant.id,
            ],
          },
        },
        select: { id: true },
      })
    ).map((row) => row.id);
    expect(tokenIds.sort()).toEqual([liveAccess.id, usedRefresh.id].sort());

    expect(
      await prisma.oAuthGrant.count({
        where: { id: { in: [live.id, expiredGrant.id] } },
      }),
    ).toBe(1);
    expect(
      await prisma.oAuthFlowState.findMany({
        where: { id: { in: [expiredFlow.id, liveFlow.id] } },
        select: { id: true },
      }),
    ).toEqual([{ id: liveFlow.id }]);
  });

  it("deletes an expired grant only once its tokens are gone, running again while batches are full", async () => {
    const grant = await connection(past());
    await prisma.oAuthToken.createMany({
      data: Array.from({ length: 1001 }, () => ({
        id: randomUUID(),
        type: "REFRESH" as const,
        grantId: grant.id,
        scopes: ["traces:read"],
        payload: {},
        expiresAt: future(),
        consumedAt: past(),
      })),
    });

    const cleaner = new OAuthCleaner();
    expect(await cleaner.processBatch()).toBe(0);
    expect(await prisma.oAuthGrant.count({ where: { id: grant.id } })).toBe(1);

    expect(await cleaner.processBatch()).toBe(60 * 60 * 1000);
    expect(await prisma.oAuthGrant.count({ where: { id: grant.id } })).toBe(0);
    expect(
      await prisma.oAuthToken.count({ where: { grantId: grant.id } }),
    ).toBe(0);
  });
});
