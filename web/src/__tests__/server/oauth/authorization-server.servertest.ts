/** @vitest-environment node */
import { randomUUID } from "node:crypto";

import { Role } from "@langfuse/shared";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import {
  approve,
  authorizationUrl,
  browser,
  decide,
  documentClient,
  newMember,
  openConsent,
  redeem,
  signInAs,
  toServer,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import { getOAuthServer } from "@/src/features/oauth/server/provider";
import {
  getIssuer,
  getMcpResource,
  hashOAuthCredential,
} from "@/src/features/oauth/server/utils";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

const TRACES = { scope: "traces:read", resource: getMcpResource() };

describe("OAuth authorization server", () => {
  describe("MCP tokens", () => {
    it("issues a token for the MCP scopes the user keeps, sends the code back with state and iss, and stores only hashes", async () => {
      const { orgId, user } = await newMember();
      const client = documentClient();
      const consent = await openConsent(client, {
        scope:
          "prompts:read prompts:write llm_connections:write gateway:invoke",
        resource: getMcpResource(),
      });
      // A client known by its document may have the MCP scopes only, and the
      // gateway scope is not for MCP.
      expect(consent.view).toEqual({
        clientName: "Example CIMD client",
        trust: "unverified",
        local: true,
        clientHost: "client.example",
        redirectTarget: "127.0.0.1",
        scopes: ["prompts:read", "prompts:write"],
      });

      const callback = await approve(consent, {
        organizationId: orgId,
        scopes: ["prompts:read"],
      });
      expect(`${callback.origin}${callback.pathname}`).toBe(client.redirectUri);
      expect(callback.searchParams.get("state")).toBe("state-1");
      expect(callback.searchParams.get("iss")).toBe(getIssuer());
      const tokens = await (await redeem(consent, callback)).json();
      expect(tokens).toMatchObject({
        token_type: "Bearer",
        scope: "prompts:read",
        expires_in: 900,
      });

      const grant = await prisma.oAuthGrant.findFirstOrThrow({
        where: { organizationMembership: { userId: user.id } },
        include: { tokens: true },
      });
      expect(grant).toMatchObject({
        scopes: ["prompts:read"],
        resources: [getMcpResource()],
      });
      expect(grant.tokens.map((t) => t.id).sort()).toEqual(
        [tokens.access_token, tokens.refresh_token]
          .map(hashOAuthCredential)
          .sort(),
      );
      const stored = JSON.stringify(grant);
      expect(stored).not.toContain(tokens.access_token);
      expect(stored).not.toContain(tokens.refresh_token);
    });
  });

  describe("consent", () => {
    /** grantsIn counts the grants bound to memberships in the organization. */
    const grantsIn = (orgId: string) =>
      prisma.oAuthGrant.count({ where: { organizationMembership: { orgId } } });

    it("sends a signed-out user to sign in and back to the request", async () => {
      const { user } = await newMember();
      const { uid } = await openConsent(documentClient(), TRACES);

      signInAs(null);
      const signedOut = await fetch(toServer(`/api/oauth/interaction/${uid}`), {
        redirect: "manual",
      });
      signInAs(user.id);

      expect(signedOut.headers.get("location")).toBe(
        `/auth/sign-in?targetPath=${encodeURIComponent(`/api/oauth/interaction/${uid}`)}`,
      );
    });

    it("refuses an approval for an organization the user is not in", async () => {
      await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const other = await createOrgProjectAndApiKey();

      const answer = await decide(consent, {
        approve: true,
        organizationId: other.orgId,
        scopes: ["traces:read"],
      });

      expect(answer.status).toBe(403);
    });

    it("tells the client the user declined", async () => {
      await newMember();
      const consent = await openConsent(documentClient(), TRACES);

      const { redirectTo } = await (
        await decide(consent, { approve: false })
      ).json();

      const denied = new URL(
        (await consent.go(redirectTo)).headers.get("location")!,
      );
      expect(denied.searchParams.get("error")).toBe("access_denied");
      expect(denied.searchParams.get("state")).toBe("state-1");
    });

    it("sends the client back with invalid_scope, before asking the user, when nothing it asks for can be granted", async () => {
      const { user } = await newMember();
      const client = documentClient();
      /** errorBackAtClient authorizes for MCP and follows the redirects back to the client, returning the error it gets. */
      const errorBackAtClient = async (scope: string) => {
        const go = browser();
        const { url } = authorizationUrl(client, {
          scope,
          resource: getMcpResource(),
        });
        let location = (await go(url)).headers.get("location")!;
        while (location.includes("/api/oauth/")) {
          location = (await go(location)).headers.get("location")!;
        }
        return new URL(location).searchParams.get("error");
      };

      // The gateway scope is not for MCP.
      expect(await errorBackAtClient(GATEWAY_SCOPE)).toBe("invalid_scope");
      // OpenID Connect is off, so a request that also asks for openid could never complete.
      expect(await errorBackAtClient("openid traces:read")).toBe(
        "invalid_scope",
      );
      expect(
        await prisma.oAuthGrant.count({
          where: { organizationMembership: { userId: user.id } },
        }),
      ).toBe(0);
    });

    it("takes one answer to a consent", async () => {
      const { orgId, user } = await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const answer = () =>
        decide(consent, {
          approve: true,
          organizationId: orgId,
          scopes: ["traces:read"],
        });

      expect((await answer()).status).toBe(200);
      expect((await answer()).status).toBe(403);
      expect(
        await prisma.oAuthGrant.count({
          where: { organizationMembership: { userId: user.id } },
        }),
      ).toBe(1);
    });

    it("treats a consent as expired when the browser's interaction cookie is for another sign-in request", async () => {
      const { orgId } = await newMember();
      const older = await openConsent(documentClient(), TRACES);
      const newer = await openConsent(documentClient(), TRACES);
      // The older request's page, sent with the newer request's cookie.
      const stale = { ...older, go: newer.go };

      const details = await stale.go(
        `/api/oauth/interaction/${stale.uid}/details`,
      );
      const answer = await decide(stale, {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      });

      expect(details.status).toBe(410);
      expect(answer.status).toBe(410);
      expect(await grantsIn(orgId)).toBe(0);
    });

    it("refuses the consent once another Langfuse user is signed in", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const other = await prisma.user.create({
        data: { email: `oauth-${randomUUID()}@example.com` },
      });
      await createOrgMembership(prisma, {
        orgId,
        userId: other.id,
        role: Role.MEMBER,
      });
      signInAs(other.id);

      const details = await consent.go(
        `/api/oauth/interaction/${consent.uid}/details`,
      );
      const answer = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      });

      expect(details.status).toBe(410);
      expect(answer.status).toBe(403);
      expect(await grantsIn(orgId)).toBe(0);
    });

    it("leaves no grant behind when saving the grant fails", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const save = vi
        .spyOn(getOAuthServer().provider.Grant.prototype, "save")
        .mockRejectedValueOnce(new Error("grant store unavailable"));
      onTestFinished(() => save.mockRestore());

      const answer = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      });

      expect(answer.status).toBe(500);
      expect(await grantsIn(orgId)).toBe(0);
    });

    it("refuses an approval with 403 once the client no longer exists", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(gatewayClient, GATEWAY);
      // As if a release dropped the built-in client while the page was open.
      const find = vi
        .spyOn(getOAuthServer().provider.Client, "find")
        .mockResolvedValueOnce(undefined);
      onTestFinished(() => find.mockRestore());

      const answer = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: [GATEWAY_SCOPE],
      });

      expect(answer.status).toBe(403);
      expect(await grantsIn(orgId)).toBe(0);
    });
  });
});
