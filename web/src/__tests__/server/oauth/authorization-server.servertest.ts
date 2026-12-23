/** @vitest-environment node */
import { randomUUID } from "node:crypto";
import { createServer as createNetServer, type AddressInfo } from "node:net";

import { Role } from "@langfuse/shared";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import {
  approve,
  authenticateFor,
  authorizationUrl,
  authorizeStatus,
  browser,
  decide,
  documentClient,
  newMember,
  openConsent,
  publishDocument,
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
} from "@/src/features/oauth/server/config";
import { REFRESH_RETRY_GRACE_MS } from "@/src/features/oauth/server/prismaAdapter";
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
  it("issues organization-bound MCP tokens within the resource's scopes and the picked access level, stores only their hashes and rotates refresh tokens", async () => {
    const { orgId, user } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "prompts:read prompts:write gateway:invoke",
      resource: getMcpResource(),
    });
    // The gateway scope is not for MCP, so it is not asked for.
    expect(consent.view).toEqual({
      clientName: "Example CIMD client",
      trust: "unverified",
      local: true,
      clientHost: "client.example",
      redirectTarget: "127.0.0.1",
      scopes: ["prompts:read", "prompts:write"],
  describe("MCP tokens", () => {
    it("issues a token for the MCP scopes the user keeps, sends the code back with state and iss, and stores only hashes", async () => {
      const { orgId, user } = await newMember();
      const client = documentClient();
      const consent = await openConsent(client, {
        scope:
          "prompts:read prompts:write llm_connections:write gateway:invoke",
        resource: getMcpResource(),
      });
      let response = await go(url);
      let location = response.headers.get("location")!;
      while (location.includes("/api/oauth/")) {
        response = await go(location);
        location = response.headers.get("location")!;
      }
      return new URL(location).searchParams.get("error");
    };
    // Nothing the client may have for MCP is asked for: back to it, not to a consent page.
    expect(await errorBackAtClient("gateway:invoke")).toBe("invalid_scope");
    // OpenID Connect is off, so a request that also asks for openid could never complete.
    expect(await errorBackAtClient("openid traces:read")).toBe("invalid_scope");
    const grantsOfUser = () =>
      prisma.oAuthGrant.count({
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
    expect(await grantsOfUser()).toBe(0);

    // A consent is answered once, and the client gets back to this server
    // whatever host the request claimed to be for.
    const once = await openConsent(client, {
      scope: "traces:read",
      headers: { "x-forwarded-host": "attacker.example" },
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
    const answer = () =>
      decide(once, {
  });


    });



          scope,
          resource: getMcpResource(),

    });
          approve: true,
          organizationId: orgId,
          scopes: ["traces:read"],
        });

      expect((await answer()).status).toBe(200);
      expect((await answer()).status).toBe(403);
      expect(

    it("treats a consent as expired when the browser's interaction cookie is for another sign-in request", async () => {
      const { orgId } = await newMember();
      const older = await openConsent(documentClient(), TRACES);
      const newer = await openConsent(documentClient(), TRACES);
      // The older request's page, sent with the newer request's cookie.
      const stale = { ...older, go: newer.go };

      const details = await stale.go(
        `/api/oauth/interaction/${stale.uid}/details`,
      );
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      });
    const first = await answer();
    expect(first.status).toBe(200);
    expect((await first.json()).redirectTo).toMatch(
      new RegExp(`^${getIssuer()}/`),
    );
    expect((await answer()).status).toBe(403);
    expect(await grantsOfUser()).toBe(1);
  });

  it("revokes the tokens issued from an authorization code that comes back", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
      expect(details.status).toBe(410);
      expect(answer.status).toBe(410);
      expect(await grantsIn(orgId)).toBe(0);
    });

    await owner.oauthConnections.revoke(target);
    for (const { access_token } of tokens) {
      expect(
        await authenticateFor(access_token, getMcpResource()),
      ).toMatchObject({ success: false });
    }
    expect((await owner.oauthConnections.list()).connections).toEqual([]);
  });

  describe("clients identified by a metadata document URL", () => {
    /** authorizeError starts an authorization for a client and returns the error page, as invalid clients are not redirected. */
    async function authorizeError(clientId: string, redirectUri: string) {
      const { status, location, body } = await authorizeStatus(
        clientId,
        redirectUri,
    it("refuses the consent once another Langfuse user is signed in", async () => {
      const { orgId } = await newMember();
      const clientId = publishDocument({
        // A right-to-left override would make the name read differently.
        client_name: "Example\u202e CIMD client",
        langfuse_allowed_scopes: ["llm_connections:write"],
      const consent = await openConsent(documentClient(), TRACES);
      const other = await prisma.user.create({
        data: { email: `oauth-${randomUUID()}@example.com` },
      });
      const client = {
        clientId,
        // Loopback callbacks may use any port.
        redirectUri: "http://127.0.0.1:53682/callback",
      };
      const consent = await openConsent(client, {
        scope: "prompts:read prompts:write llm_connections:write",
        resource: getMcpResource(),
      });
      expect(consent.view).toMatchObject({
        clientName: "Example CIMD client",
        clientHost: "client.example",
        trust: "unverified",
        scopes: ["prompts:read", "prompts:write"],
      });
      const { tokens } = await approve(client, consent, {
      signInAs(other.id);

    it("refuses documents with callbacks that are neither https nor loopback", async () => {
      for (const redirectUri of [
        "http://attacker.example/callback",
        "com.example.app:/callback",
      ]) {
        const clientId = publishDocument({ redirect_uris: [redirectUri] });
        expect((await authorizeError(clientId, redirectUri)).status).toBe(400);
      const details = await consent.go(
        `/api/oauth/interaction/${consent.uid}/details`,
      );
      const { port } = listener.address() as AddressInfo;
      for (const host of ["127.0.0.1", "localhost"]) {
        const { status } = await authorizeError(
          `https://${host}:${port}/client.json`,
          "http://127.0.0.1/callback",
        );
        expect(status).toBe(400);
      }
      await new Promise((resolve) => listener.close(resolve));
      expect(connections).toBe(0);
    });

    it("refuses documents whose client_id is another URL or that carry a secret", async () => {
      const mismatched = publishDocument({
        client_id: "https://client.example/other/client.json",
      });
      expect(
        (await authorizeError(mismatched, "http://127.0.0.1/callback")).body,
      ).toContain("client_id does not match");
      const withSecret = publishDocument({ client_secret: "shared" });
      expect(
        (await authorizeError(withSecret, "http://127.0.0.1/callback")).body,
      ).toContain("must not contain client_secret");
    });
  });
});
