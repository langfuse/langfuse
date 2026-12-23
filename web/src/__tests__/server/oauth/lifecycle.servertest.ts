/** @vitest-environment node */
import { prisma } from "@langfuse/shared/src/db";

import {
  approveConsent,
  authenticateFor,
  decide,
  documentClient,
  newMember,
  openConsent,
  signIn,
  tokenClient,
  tokenRow,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import {
  getMcpResource,
  hashOAuthCredential,
} from "@/src/features/oauth/server/config";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

/*
 * Lifetimes, tested by moving a row's expiry into the past instead of
 * waiting. The values are pinned on purpose: they are what the PR promises.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const PAST = new Date(Date.now() - MINUTE);

/** expectExpiryIn checks an expiry is `duration` from now, give or take the test's own runtime. */
function expectExpiryIn(expiresAt: Date | null, duration: number) {
  expect(expiresAt).not.toBeNull();
  expect(Math.abs(expiresAt!.getTime() - (Date.now() + duration))).toBeLessThan(
    30 * SECOND,
  );
}

async function signedIn() {
  const { orgId } = await newMember();
  const client = documentClient();
  const tokens = await signIn(
    client,
    { scope: "traces:read", resource: getMcpResource() },
    { organizationId: orgId, access: "read" },
  );
  return { orgId, client, tokens };
}

describe("lifetimes of codes, consents, tokens and grants", () => {
  it("issues access tokens for 15 minutes, refresh tokens for 30 days and grants for 365 days", async () => {
    const { tokens } = await signedIn();
    const access = await tokenRow(tokens.access_token);
    expectExpiryIn(access.expiresAt, 15 * MINUTE);
    expectExpiryIn((await tokenRow(tokens.refresh_token)).expiresAt, 30 * DAY);
    const grant = await prisma.oAuthGrant.findUniqueOrThrow({
      where: { id: access.grantId },
    });
    expectExpiryIn(grant.expiresAt, 365 * DAY);
  });

  it("keeps a consent open for 10 minutes and an authorization code for 60 seconds", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    const interaction = await prisma.oAuthFlowState.findUniqueOrThrow({
      where: { kind_id: { kind: "Interaction", id: consent.uid } },
    });
    expectExpiryIn(interaction.expiresAt, 10 * MINUTE);

    const callback = await approveConsent(consent, {
      organizationId: orgId,
      access: "read",
    });
    const code = await prisma.oAuthFlowState.findUniqueOrThrow({
      where: {
        kind_id: {
          kind: "AuthorizationCode",
          id: hashOAuthCredential(callback.searchParams.get("code")!),
        },
      },
    });
    expectExpiryIn(code.expiresAt, MINUTE);
  });

  it("refuses an expired access token, which the client replaces with its refresh token", async () => {
    const { client, tokens } = await signedIn();
    await prisma.oAuthToken.update({
      where: { id: hashOAuthCredential(tokens.access_token) },
      data: { expiresAt: PAST },
    });
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });

    const refreshed = await tokenClient(client).refresh(tokens.refresh_token);
    expect(refreshed.status).toBe(200);
    expect(
      await authenticateFor(
        (await refreshed.json()).access_token,
        getMcpResource(),
      ),
    ).toMatchObject({ success: true });
  });

  it("refuses a refresh token left unused for 30 days", async () => {
    const { client, tokens } = await signedIn();
    await prisma.oAuthToken.update({
      where: { id: hashOAuthCredential(tokens.refresh_token) },
      data: { expiresAt: PAST },
    });
    const response = await tokenClient(client).refresh(tokens.refresh_token);
    expect((await response.json()).error).toBe("invalid_grant");
  });

  it("ends every token of a grant once the grant is 365 days old", async () => {
    const { client, tokens } = await signedIn();
    const { grantId } = await tokenRow(tokens.access_token);
    await prisma.oAuthGrant.update({
      where: { id: grantId },
      data: { expiresAt: PAST },
    });
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });
    const response = await tokenClient(client).refresh(tokens.refresh_token);
    expect((await response.json()).error).toBe("invalid_grant");
  });

  it("refuses to answer a consent left open past its 10 minutes", async () => {
    const { orgId } = await newMember();
    const consent = await openConsent(documentClient(), {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    await prisma.oAuthFlowState.update({
      where: { kind_id: { kind: "Interaction", id: consent.uid } },
      data: { expiresAt: PAST },
    });
    expect(
      (await consent.go(`/api/oauth/interaction/${consent.uid}/details`))
        .status,
    ).toBe(410);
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

  it("refuses an authorization code redeemed after its 60 seconds", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    const callback = await approveConsent(consent, {
      organizationId: orgId,
      access: "read",
    });
    const code = callback.searchParams.get("code")!;
    await prisma.oAuthFlowState.update({
      where: {
        kind_id: { kind: "AuthorizationCode", id: hashOAuthCredential(code) },
      },
      data: { expiresAt: PAST },
    });
    const response = await tokenClient(client).token({
      grant_type: "authorization_code",
      code,
      redirect_uri: client.redirectUri,
      code_verifier: consent.verifier,
    });
    expect((await response.json()).error).toBe("invalid_grant");
  });

  it("keeps used refresh tokens until they expire, so a replay days later still ends the grant", async () => {
    const { client, tokens } = await signedIn();
    const { grantId } = await tokenRow(tokens.refresh_token);
    const { refresh } = tokenClient(client);

    // A thief refreshes with a stolen token; the client comes back days later.
    const stolen = await (await refresh(tokens.refresh_token)).json();
    await prisma.oAuthToken.update({
      where: { id: hashOAuthCredential(tokens.refresh_token) },
      data: { consumedAt: new Date(Date.now() - 2 * DAY) },
    });
    const next = await (await refresh(stolen.refresh_token)).json();
    expect(next.refresh_token).toBeDefined();

    const replay = await refresh(tokens.refresh_token);
    expect((await replay.json()).error).toBe("invalid_grant");
    expect(await prisma.oAuthGrant.count({ where: { id: grantId } })).toBe(0);
    expect((await refresh(next.refresh_token)).status).toBe(400);
  });

  it("sweeps expired tokens and grants of connections that never come back, on anyone's sign-in", async () => {
    const abandoned = await signedIn();
    const { grantId } = await tokenRow(abandoned.tokens.access_token);
    await prisma.oAuthToken.update({
      where: { id: hashOAuthCredential(abandoned.tokens.access_token) },
      data: { expiresAt: PAST },
    });
    const expired = await signedIn();
    const { grantId: expiredGrantId } = await tokenRow(
      expired.tokens.refresh_token,
    );
    await prisma.oAuthGrant.update({
      where: { id: expiredGrantId },
      data: { expiresAt: PAST },
    });

    // Someone else signs in; neither connection ever refreshes again.
    const { orgId } = await newMember();
    await signIn(
      documentClient(),
      { scope: "traces:read", resource: getMcpResource() },
      { organizationId: orgId, access: "read" },
    );

    expect(
      await prisma.oAuthToken.count({
        where: { id: hashOAuthCredential(abandoned.tokens.access_token) },
      }),
    ).toBe(0);
    expect(await prisma.oAuthGrant.count({ where: { id: grantId } })).toBe(1);
    expect(
      await prisma.oAuthGrant.count({ where: { id: expiredGrantId } }),
    ).toBe(0);
  });

  it("deletes a grant's expired tokens on each refresh, and expired flow state on each sign-in", async () => {
    const { client, tokens } = await signedIn();
    const { grantId } = await tokenRow(tokens.access_token);
    const { refresh } = tokenClient(client);

    const second = await (await refresh(tokens.refresh_token)).json();
    await prisma.oAuthToken.update({
      where: { id: hashOAuthCredential(tokens.access_token) },
      data: { expiresAt: PAST },
    });
    await refresh(second.refresh_token);
    const ids = (
      await prisma.oAuthToken.findMany({
        where: { grantId },
        select: { id: true },
      })
    ).map((row) => row.id);
    expect(ids).not.toContain(hashOAuthCredential(tokens.access_token));
    // Used, but kept until it expires to detect a replay.
    expect(ids).toContain(hashOAuthCredential(tokens.refresh_token));

    const stale = await prisma.oAuthFlowState.create({
      data: {
        kind: "Session",
        id: `stale-${grantId}`,
        payload: {},
        expiresAt: PAST,
      },
    });
    // Opening a consent starts an interaction, which clears expired flow state.
    await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    expect(
      await prisma.oAuthFlowState.count({
        where: { kind: stale.kind, id: stale.id },
      }),
    ).toBe(0);
  });
});
