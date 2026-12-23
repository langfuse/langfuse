/** @vitest-environment node */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";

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
} from "@/src/features/oauth/server/config";
import {
  GATEWAY_SCOPE,
  groupScopes,
  presetLevel,
  scopesForLevels,
} from "@/src/features/oauth/scopes";
import { REFRESH_RETRY_GRACE_MS } from "@/src/features/oauth/server/prismaAdapter";
} from "@/src/features/oauth/server/utils";

const { mockGetServerAuthSession } = vi.hoisted(() => ({
  mockGetServerAuthSession: vi.fn(),
}));

vi.mock("@/src/server/auth", () => ({
  getServerAuthSession: (...args: unknown[]) =>
    mockGetServerAuthSession(...args),
}));

vi.mock("@/src/env.mjs", async (importOriginal) => {
  const actual = await importOriginal<{ env: typeof env }>();
  return {
    ...actual,
    env: {
      ...actual.env,
      LANGFUSE_OAUTH_SERVER_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      // So role changes and revocation show without waiting for a cache.
      LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: "false",
    },
  };
});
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
      verified: false,
      local: true,
      clientHost: "client.example",
      redirectTarget: "127.0.0.1",
      scopes: ["prompts:read", "prompts:write"],
    });

    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });
    expect(tokens).toMatchObject({ scope: "prompts:read", expires_in: 900 });
    expect(tokens.access_token).toMatch(/^lf_oat_/);
    expect(tokens.refresh_token).toMatch(/^lf_ort_/);

    const membership = await prisma.organizationMembership.findUniqueOrThrow({
      where: { orgId_userId: { orgId, userId: user.id } },
    });
    const grant = await prisma.oAuthGrant.findFirstOrThrow({
      where: { orgMembershipId: membership.id },
      include: { tokens: true },
    });
    expect(grant).toMatchObject({
      scopes: ["prompts:read"],
      resources: [getMcpResource()],
    });
    // Only hashes are stored, and the tokens appear nowhere in a row.
    expect(grant.tokens.map((t) => t.id).sort()).toEqual(
      [tokens.access_token, tokens.refresh_token]
        .map(hashOAuthCredential)
        .sort(),
    );
    const stored = JSON.stringify(grant);
    expect(stored).not.toContain(tokens.access_token);
    expect(stored).not.toContain(tokens.refresh_token);

    const { token } = tokenClient(client);
    const refresh = (refreshToken: string) =>
      token({ grant_type: "refresh_token", refresh_token: refreshToken });
    const refreshed = await (await refresh(tokens.refresh_token)).json();
    expect(refreshed.refresh_token).toMatch(/^lf_ort_/);
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);

    // A client retrying a refresh whose answer it lost gets tokens once; any
    // further use of that refresh token is replay, which ends the grant.
    expect((await refresh(tokens.refresh_token)).status).toBe(200);
    const replay = await refresh(tokens.refresh_token);
    expect((await replay.json()).error).toBe("invalid_grant");
    expect(await prisma.oAuthGrant.count({ where: { id: grant.id } })).toBe(0);
    expect(
      await prisma.oAuthToken.count({ where: { grantId: grant.id } }),
    ).toBe(0);

    // Past the retry window, even a first reuse is replay.
    const { tokens: later } = await approve(
      client,
      await openConsent(client, {
        scope: "traces:read",
        resource: getMcpResource(),
      }),
      { organizationId: orgId, access: "read" },
    );
    expect((await refresh(later.refresh_token)).status).toBe(200);
    const used = await prisma.oAuthToken.update({
      where: { id: hashOAuthCredential(later.refresh_token) },
      data: {
        consumedAt: new Date(Date.now() - REFRESH_RETRY_GRACE_MS - 1000),
      },
    });
    const lateReplay = await refresh(later.refresh_token);
    expect((await lateReplay.json()).error).toBe("invalid_grant");
    expect(await prisma.oAuthGrant.count({ where: { id: used.grantId } })).toBe(
      0,
    );
  });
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

  it("sends signed-out users to sign in, refuses organizations the user is not in, reports a denial and refuses to ask for nothing", async () => {
    const { orgId, user } = await newMember();
    const client = documentClient();
    const { go, uid } = await openConsent(client, { scope: "traces:read" });

    mockGetServerAuthSession.mockResolvedValueOnce(null);
    const signedOut = await fetch(`${baseUrl}/api/oauth/interaction/${uid}`, {
      redirect: "manual",
    });
    expect(signedOut.headers.get("location")).toBe(
      `/auth/sign-in?targetPath=${encodeURIComponent(`/api/oauth/interaction/${uid}`)}`,
    );

    const other = await createOrgProjectAndApiKey();
    expect(
      (
        await go(
          `/api/oauth/interaction/${uid}/decision`,
          postJson({
            approve: true,
            organizationId: other.orgId,
            scopes: ["traces:read"],
          }),
        )
      ).status,
    ).toBe(403);

    const { redirectTo } = await (
      await go(
        `/api/oauth/interaction/${uid}/decision`,
        postJson({ approve: false }),
      )
    ).json();
    const denied = new URL((await go(redirectTo)).headers.get("location")!);
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(denied.searchParams.get("state")).toBe("state-1");

    /** errorBackAtClient authorizes for MCP and follows the redirects back to the client, returning the error it gets. */
    const errorBackAtClient = async (scope: string) => {
      const go = browser();
      let response = await go(
        `/api/oauth/authorize?${new URLSearchParams({
          client_id: client.clientId,
          redirect_uri: client.redirectUri,
          response_type: "code",
          scope,
          resource: getMcpResource(),
          state: "state-1",
          code_challenge: createHash("sha256").update("v").digest("base64url"),
          code_challenge_method: "S256",
        })}`,
      );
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
        where: { organizationMembership: { userId: user.id } },
      });
    expect(await grantsOfUser()).toBe(0);

    // A consent is answered once, and the client gets back to this server
    // whatever host the request claimed to be for.
    const once = await openConsent(client, {
      scope: "traces:read",
      headers: { "x-forwarded-host": "attacker.example" },
    });
    const answer = () =>
      once.go(
        `/api/oauth/interaction/${once.uid}/decision`,
        postJson({
          approve: true,
          organizationId: orgId,
          scopes: ["traces:read"],
        });

  it("revokes the tokens issued from an authorization code that comes back", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    const { tokens, exchange } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });
    expect((await (await exchange()).json()).error).toBe("invalid_grant");
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });
  });

  it("lists the user's own connections, one per application and organization with what they may do, and lets only them disconnect one", async () => {
    const { orgId, projectId, user } = await newMember();
    const client = documentClient();
    const signIn = async (scope: string) =>
      (
        await approve(
          client,
          await openConsent(client, { scope, resource: getMcpResource() }),
          { organizationId: orgId, access: "write" },
        )
      ).tokens;
    // Signing in again, say from another machine, adds a sign-in, not a row.
    const tokens = [
      await signIn("traces:read"),
      await signIn("prompts:read prompts:write"),
    ];

    const callerFor = async (role: Role, userId?: string) => {
      const id =
        userId ??
        (
          await prisma.user.create({
            data: { email: `oauth-${randomUUID()}@example.com` },
          })
        ).id;
      if (!userId) {
        await createOrgMembership(prisma, { orgId, userId: id, role });
      }
      const session = createSession({
        user: { id },
        organizations: [{ id: orgId, role, projects: [{ id: projectId }] }],
      expect((await answer()).status).toBe(200);
      expect((await answer()).status).toBe(403);
      expect(
        await authenticateFor(access_token, getMcpResource()),
      ).toMatchObject({ success: false });
    }
    expect((await owner.oauthConnections.list()).connections).toEqual([]);
  });

  describe("clients identified by a metadata document URL", () => {
    /** authorizeError starts an authorization for a client and returns the error page, as invalid clients are not redirected. */
    async function authorizeError(clientId: string, redirectUri: string) {
      const response = await fetch(
        `${baseUrl}/api/oauth/authorize?${new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: "prompts:read",
          resource: getMcpResource(),
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          code_challenge_method: "S256",
        })}`,
        { redirect: "manual" },
    it("treats a consent as expired when the browser's interaction cookie is for another sign-in request", async () => {
      const { orgId } = await newMember();
      const clientId = publishDocument({
        // A right-to-left override would make the name read differently.
        client_name: "Example\u202e CIMD client",
        langfuse_allowed_scopes: ["llm_connections:write"],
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
        verified: false,
        scopes: ["prompts:read", "prompts:write"],
      });
      const { tokens } = await approve(client, consent, {
        organizationId: orgId,
        access: "read",
      });
      expect(tokens.scope).toBe("prompts:read");
      expect(
        await prisma.oAuthClient.findUniqueOrThrow({
          where: { clientId },
          select: { registration: true, name: true },
        }),
      ).toEqual({ registration: "CIMD", name: "Example CIMD client" });
    });

    it("signs in ChatGPT and Claude Code with the documents they publish, verifying only well-known clients on callbacks that end at their own backend", async () => {
      const { orgId } = await newMember();
      /** serveAt publishes a document at a client's real URL. */
      const serveAt = (clientId: string, metadata: Record<string, unknown>) => {
        documents.set(clientId, { client_id: clientId, ...metadata });
        return clientId;
      };
      const grantTypes = ["authorization_code", "refresh_token"];
      const clients = [
        {
          // ChatGPT lists none and private_key_jwt; none is the one this server allows.
          clientId: serveAt("https://chatgpt.com/oauth/client.json", {
            client_name: "ChatGPT",
            client_uri: "https://chatgpt.com/",
            redirect_uris: [
              "https://chatgpt.com/connector_platform_oauth_redirect",
            ],
            token_endpoint_auth_method: "private_key_jwt",
            token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
            token_endpoint_auth_signing_alg: "RS256",
            jwks_uri: "https://chatgpt.com/oauth/jwks.json",
            grant_types: grantTypes,
            response_types: ["code"],
          }),
          redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
          view: { clientName: "ChatGPT", verified: true, local: false },
        },
        {
          // Claude Code registers port-less loopback callbacks and listens on
          // any port; any program on the device could claim to be it.
          clientId: serveAt(
            "https://claude.ai/oauth/claude-code-client-metadata",
            {
              client_name: "Claude Code",
              redirect_uris: [
                "http://localhost/callback",
                "http://127.0.0.1/callback",
              ],
              application_type: "native",
              grant_types: grantTypes,
              response_types: ["code"],
              token_endpoint_auth_method: "none",
            },
          ),
          redirectUri: "http://localhost:3118/callback",
          view: { clientName: "Claude Code", verified: false, local: true },
        },
        {
          // vscode.dev/redirect relays the code to a target named in state,
          // a loopback port included, so it is not the client's own backend.
          clientId: serveAt("https://vscode.dev/oauth/client-metadata.json", {
            client_name: "Visual Studio Code",
            redirect_uris: [
              "http://127.0.0.1:33418/",
              "https://vscode.dev/redirect",
            ],
            application_type: "native",
            grant_types: grantTypes,
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          }),
          redirectUri: "https://vscode.dev/redirect",
          view: {
            clientName: "Visual Studio Code",
            verified: false,
            local: false,
          },
        },
        {
          // Anyone can publish a document for a web client; Langfuse does not know who.
          clientId: publishDocument({
            client_name: "Some web tool",
            redirect_uris: ["https://tool.example/callback"],
          }),
          redirectUri: "https://tool.example/callback",
          view: { clientName: "Some web tool", verified: false, local: false },
        },
      const consent = await openConsent(documentClient(), TRACES);
      const other = await prisma.user.create({
        data: { email: `oauth-${randomUUID()}@example.com` },
      });
      await new Promise<void>((resolve) =>
        listener.listen(0, "127.0.0.1", resolve),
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
      const mismatched = publishDocument();
      documents.set(mismatched, {
        ...documents.get(mismatched),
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
