/** @vitest-environment node */
import { randomUUID } from "node:crypto";

import { Role } from "@langfuse/shared";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import {
  approve,
  connect,
  decide,
  documentClient,
  mcpAccepts,
  newMember,
  openConsent,
  advanceClock,
  redeem,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { getMcpResource } from "@/src/features/oauth/server/utils";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

/*
 * Lifetimes, checked on both sides of each limit by moving the clock. The
 * values are pinned on purpose: they are what the PR promises.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

const TRACES = { scope: "traces:read", resource: getMcpResource() };

async function connected() {
  const { orgId, projectId, user } = await newMember();
  const client = documentClient();
  const tokens = await connect(client, TRACES, { organizationId: orgId });
  return { orgId, projectId, user, client, tokens };
}

const errorOf = async (response: Response) =>
  (await response.json()).error as string | undefined;

describe("lifetimes of codes, consents, tokens and grants", () => {
  it("accepts an access token for 1 hour, after which the client refreshes it", async () => {
    const { client, tokens } = await connected();

    advanceClock(60 * MINUTE - 10 * SECOND);
    expect(await mcpAccepts(tokens.access_token)).toBe(true);
    advanceClock(20 * SECOND);
    expect(await mcpAccepts(tokens.access_token)).toBe(false);

    const refreshed = await tokenClient(client).refresh(tokens.refresh_token);
    expect(refreshed.status).toBe(200);
    expect(await mcpAccepts((await refreshed.json()).access_token)).toBe(true);
  });

  it("accepts a refresh token for 30 days after it was issued", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const first = await connect(client, TRACES, { organizationId: orgId });
    const second = await connect(client, TRACES, { organizationId: orgId });
    const { refresh } = tokenClient(client);

    advanceClock(30 * DAY - MINUTE);
    expect((await refresh(first.refresh_token)).status).toBe(200);
    advanceClock(2 * MINUTE);
    expect(await errorOf(await refresh(second.refresh_token))).toBe(
      "invalid_grant",
    );
  });

  it("ends a connection 90 days after the user approved it, however often the client refreshes", async () => {
    const { client, tokens } = await connected();
    const { refresh } = tokenClient(client);
    let current = tokens;
    const refreshAfter = async (ms: number) => {
      advanceClock(ms);
      const response = await refresh(current.refresh_token);
      expect(response.status).toBe(200);
      current = await response.json();
    };

    // Every four weeks, within each refresh token's 30 days, up to day 84.
    for (let week = 4; week <= 12; week += 4) await refreshAfter(28 * DAY);
    // Five minutes before the end, so this access token outlives the grant.
    await refreshAfter(6 * DAY - 5 * MINUTE);
    expect(await mcpAccepts(current.access_token)).toBe(true);

    advanceClock(10 * MINUTE);
    expect(await mcpAccepts(current.access_token)).toBe(false);
    expect(await errorOf(await refresh(current.refresh_token))).toBe(
      "invalid_grant",
    );
  });

  it("keeps a consent open for 10 minutes", async () => {
    const { orgId } = await newMember();
    const consent = await openConsent(documentClient(), TRACES);
    const details = () =>
      consent.go(`/api/oauth/interaction/${consent.uid}/details`);

    advanceClock(10 * MINUTE - 10 * SECOND);
    expect((await details()).status).toBe(200);
    advanceClock(20 * SECOND);
    expect((await details()).status).toBe(410);
    expect(
      (
        await decide(consent, {
          approve: true,
          organizationId: orgId,
          scopes: ["traces:read"],
        })
      ).status,
    ).toBe(410);
  });

  it("redeems an authorization code within 2 minutes, not after", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const approved = async () => {
      const consent = await openConsent(client, TRACES);
      return {
        consent,
        callback: await approve(consent, { organizationId: orgId }),
      };
    };
    const early = await approved();
    const late = await approved();

    advanceClock(2 * MINUTE - 5 * SECOND);
    expect((await redeem(early.consent, early.callback)).status).toBe(200);
    advanceClock(10 * SECOND);
    expect(await errorOf(await redeem(late.consent, late.callback))).toBe(
      "invalid_grant",
    );
  });

  it("lets a client use a refresh token again for 30 seconds after rotating it", async () => {
    const { client, tokens } = await connected();
    const { refresh } = tokenClient(client);
    const rotated = await (await refresh(tokens.refresh_token)).json();

    advanceClock(25 * SECOND);
    expect((await refresh(tokens.refresh_token)).status).toBe(200);
    expect(await mcpAccepts(rotated.access_token)).toBe(true);
    advanceClock(10 * SECOND);
    expect(await errorOf(await refresh(tokens.refresh_token))).toBe(
      "invalid_grant",
    );
    expect(await mcpAccepts(rotated.access_token)).toBe(false);
  });

  it("ends the grant when a used refresh token comes back, however late", async () => {
    const { client, tokens } = await connected();
    const { refresh } = tokenClient(client);

    // A thief refreshes with a stolen token; the client comes back days later.
    const stolen = await (await refresh(tokens.refresh_token)).json();
    advanceClock(2 * DAY);
    const next = await (await refresh(stolen.refresh_token)).json();
    expect(next.refresh_token).toBeDefined();

    expect(await errorOf(await refresh(tokens.refresh_token))).toBe(
      "invalid_grant",
    );
    expect(await mcpAccepts(next.access_token)).toBe(false);
    expect(await errorOf(await refresh(next.refresh_token))).toBe(
      "invalid_grant",
    );
  });
});

describe("how a connection ends", () => {
  const endings = async (orgId: string) =>
    (
      await prisma.auditLog.findMany({
        where: { orgId, resourceType: "oauthGrant", action: "delete" },
        select: { userId: true, after: true },
      })
    ).map(({ userId, after }) => ({
      userId,
      reason: JSON.parse(after ?? "{}").reason,
    }));

  it("records who ended it and why: the client, a reused credential, or removing the member", async () => {
    const revoked = await connected();
    await tokenClient(revoked.client).revoke(revoked.tokens.refresh_token);
    expect(await endings(revoked.orgId)).toEqual([
      { userId: revoked.user.id, reason: "client" },
    ]);

    const reused = await connected();
    const { refresh } = tokenClient(reused.client);
    await refresh(reused.tokens.refresh_token);
    advanceClock(MINUTE);
    await refresh(reused.tokens.refresh_token);
    expect(await endings(reused.orgId)).toEqual([
      { userId: reused.user.id, reason: "refresh_reuse" },
    ]);

    const { orgId, user } = await newMember();
    const consent = await openConsent(documentClient(), TRACES);
    const callback = await approve(consent, { organizationId: orgId });
    await redeem(consent, callback);
    await redeem(consent, callback);
    expect(await endings(orgId)).toEqual([
      { userId: user.id, reason: "code_reuse" },
    ]);

    const removed = await connected();
    const owner = await prisma.user.create({
      data: { email: `oauth-${randomUUID()}@example.com` },
    });
    await createOrgMembership(prisma, {
      orgId: removed.orgId,
      userId: owner.id,
      role: Role.OWNER,
    });
    const membership = await prisma.organizationMembership.findUniqueOrThrow({
      where: {
        orgId_userId: { orgId: removed.orgId, userId: removed.user.id },
      },
    });
    await appRouter
      .createCaller({
        ...createInnerTRPCContext({
          session: createSession({
            user: { id: owner.id },
            organizations: [
              {
                id: removed.orgId,
                role: Role.OWNER,
                projects: [{ id: removed.projectId }],
              },
            ],
          }),
          headers: {},
        }),
        prisma,
      })
      .members.deleteMembership({
        orgId: removed.orgId,
        orgMembershipId: membership.id,
      });
    expect(await endings(removed.orgId)).toEqual([
      { userId: owner.id, reason: "membership_removed" },
    ]);
  });
});
