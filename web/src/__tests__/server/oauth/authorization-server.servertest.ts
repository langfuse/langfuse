/** @vitest-environment node */
import { randomUUID } from "node:crypto";
import type { NextApiRequest } from "next";

import { Role, UnauthorizedError } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { env } from "@/src/env.mjs";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import {
  approve,
  authorizationUrl,
  bearer,
  browser,
  connect,
  decide,
  documentClient,
  gatewayClient,
  initializeMcp,
  mcpAccepts,
  newMember,
  openConsent,
  redeem,
  resolveAtGateway,
  signIn,
  signInAs,
  toServer,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { type GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import { getOAuthServer } from "@/src/features/oauth/server/provider";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
  getMcpResourceMetadataUrl,
  hashOAuthCredential,
} from "@/src/features/oauth/server/utils";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { authorize } from "@/src/features/rbac/authorize";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

const TRACES = { scope: "traces:read", resource: getMcpResource() };

}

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

    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });
    expect(tokens).toMatchObject({ scope: "prompts:read", expires_in: 900 });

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

    const { refresh } = tokenClient(client);
    const refreshed = await (await refresh(tokens.refresh_token)).json();
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);

    // Refresh tokens are single use: presenting one again is replay, which
    // ends the grant and its tokens.
    const replay = await refresh(tokens.refresh_token);
    expect((await replay.json()).error).toBe("invalid_grant");
    expect(await prisma.oAuthGrant.count({ where: { id: grant.id } })).toBe(0);
    expect(
      await prisma.oAuthToken.count({ where: { grantId: grant.id } }),
    ).toBe(0);
  });

  it("accepts its tokens at MCP only, within their scopes and the user's current role, until the user leaves the organization", async () => {
    const { orgId, projectId, user } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "prompts:read prompts:write",
      resource: getMcpResource(),
    });
    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "write",
    });

    const auth = await authenticateFor(tokens.access_token, getMcpResource());
    if (!auth.success) throw auth.error;
    const can = (action: "prompts:CUD" | "traces:read") =>
      authorize(
        auth.context,
        OrganizationId(orgId),
        action,
        ProjectId(projectId),
      ).success;
    expect(can("prompts:CUD")).toBe(true);
    // The user could read traces, the token was not granted it.
    expect(can("traces:read")).toBe(false);
    expect((await initializeMcp(bearer(tokens.access_token))).status).toBe(200);

    // Not an API key: the public API and the gateway refuse it.
    expect(
      await enforceAuth({
        req: {
          headers: bearer(tokens.access_token),
          query: {},
          url: "/api/public/traces",
        } as unknown as NextApiRequest,
        action: "traces:read",
      }),
    ).toMatchObject({ success: false, error: expect.any(UnauthorizedError) });
    await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject({
      status: 401,
    });

    // Leaving the organization deletes the grant and its tokens.
    await deleteOrgMembership(prisma, { orgId, userId: user.id });
    expect(
      await prisma.oAuthToken.count({
        where: { id: hashOAuthCredential(tokens.access_token) },
      }),
    ).toBe(0);
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false, error: expect.any(UnauthorizedError) });
  });

  it("issues gateway tokens to the built-in client, unregistered, that the AI gateway resolves as the user and nothing else accepts", async () => {
    const { orgId, user } = await newMember();
    const client = gatewayClient;
    const consent = await openConsent(client, { scope: "gateway:invoke" });
    // Langfuse's own app, though a program on the device could pose as it.
    expect(consent.view).toMatchObject({
      clientName: "Langfuse AI gateway",
      trust: "langfuse",
      local: true,
      clientHost: null,
      scopes: ["gateway:invoke"],
    });

    // The user must be in the organization.
    const other = await createOrgProjectAndApiKey();
    expect(
      (
        await decide(consent, {
          approve: true,
          organizationId: other.orgId,
          scopes: [GATEWAY_SCOPE],
        })
      ).status,
    ).toBe(403);

    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });
    expect(tokens.scope).toBe("gateway:invoke");
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });

    const resolved = await resolveAtGateway(tokens.access_token);
    expect(resolved).toMatchObject({
      organizationId: orgId,
      userId: user.id,
      apiKeyName: "Langfuse AI gateway (OAuth)",
      keyAllowedModels: null,
    });

    // Turning the server off stops the gateway accepting its tokens, cached or not.
    const flags = env as { LANGFUSE_OAUTH_SERVER_ENABLED?: string };
    flags.LANGFUSE_OAUTH_SERVER_ENABLED = "false";
    try {
      await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject(
        { status: 401 },
      );
    });


    });
  });

    });


      await expect(
        new GatewayApiKeyAuthenticator(prisma, {
          resolveCache: {
            get: async () => resolved,
            invalidateApiKey: vi.fn(),
          } as unknown as GatewayResolveCache,
        }).authenticateKey({
    });


    });



          fastHashedSecretKey: hashOAuthCredential(tokens.access_token),
          apiFormat: "anthropic.messages",
        }),
      ).rejects.toMatchObject({ status: 401 });
    } finally {
      flags.LANGFUSE_OAUTH_SERVER_ENABLED = "true";
    }
    await expect(resolveAtGateway(tokens.refresh_token)).rejects.toMatchObject({
      status: 401,
    });
    // Calling models does not extend to the user's gateway MCP servers.
    await expect(
      new GatewayMcpResolveService(prisma).resolve({
        fastHashedSecretKey: hashOAuthCredential(tokens.access_token),
        serverName: "any",
        requestBytes: 1,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "invalid_gateway_authorization",
    });
    expect(
      await prisma.oAuthToken.findUniqueOrThrow({
        where: { id: hashOAuthCredential(tokens.access_token) },
        select: { resource: true },
      }),
    ).toEqual({ resource: getGatewayResource() });
    expect(
      await prisma.oAuthClient.findUniqueOrThrow({
        where: { clientId: client.clientId },
        select: { registration: true },
      }),
    ).toEqual({ registration: "BUILT_IN" });

    // Revoking the refresh token ends the grant, and with it access tokens.
    await tokenClient(client).revoke(tokens.refresh_token);
    await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject({
      status: 401,
    });

    // A context the gateway cached stops working once the user leaves the
    // organization, which deletes their tokens without evicting the cache.
    const second = await signIn(
      client,
      { scope: "gateway:invoke" },
      { organizationId: orgId, access: "read" },
    );
    const context = await resolveAtGateway(second.access_token);
    const invalidateApiKey = vi.fn();
    const cachedGateway = new GatewayApiKeyAuthenticator(prisma, {
      resolveCache: {
        get: async () => context,
        invalidateApiKey,
      } as unknown as GatewayResolveCache,
    });
    await deleteOrgMembership(prisma, { orgId, userId: user.id });
    await expect(
      cachedGateway.authenticateKey({
        fastHashedSecretKey: hashOAuthCredential(second.access_token),
        apiFormat: "anthropic.messages",
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(invalidateApiKey).toHaveBeenCalled();
  });

  it("lets MCP clients discover the server, with no dynamic registration and no OpenID Connect", async () => {
    const unauthenticated = await initializeMcp();
    expect(unauthenticated.status).toBe(401);
    const challenge = unauthenticated.headers.get("www-authenticate");
    expect(challenge).toContain(
      `Bearer resource_metadata="${getMcpResourceMetadataUrl()}"`,
    );
    expect(challenge).toContain("prompts:read");
    expect(
      (await initializeMcp(bearer("unknown-token"))).headers.get(
        "www-authenticate",
      ),
    ).toContain('Bearer error="invalid_token"');

    const resourceMetadata = (path: string) =>
      fetch(toServer(`/api/well-known/oauth-protected-resource${path}`));
    for (const path of ["", "?path=api&path=public&path=mcp"]) {
      expect(await (await resourceMetadata(path)).json()).toMatchObject({
        resource: getMcpResource(),
        authorization_servers: [getIssuer()],
      });
    }
    expect(await (await resourceMetadata("?path=ai-gateway")).json()).toEqual(
      expect.objectContaining({
        resource: getGatewayResource(),
        scopes_supported: [GATEWAY_SCOPE],
      }),
    );
    expect((await resourceMetadata("?path=api&path=public")).status).toBe(404);

    const metadata = await (
      await fetch(toServer("/api/oauth/.well-known/openid-configuration"))
    ).json();
    expect(metadata).toMatchObject({
      issuer: getIssuer(),
      token_endpoint: `${getIssuer()}/api/oauth/token`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    for (const key of [
      "registration_endpoint",
      "userinfo_endpoint",
      "introspection_endpoint",
      "id_token_signing_alg_values_supported",
    ]) {
      expect(metadata).not.toHaveProperty(key);
    }
    expect(
      (
        await fetch(toServer("/api/oauth/register"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ redirect_uris: ["http://127.0.0.1/cb"] }),
        })
      ).status,
    ).toBe(404);
  });

  it("sends signed-out users to sign in, refuses organizations the user is not in, reports a denial and refuses to ask for nothing", async () => {
    const { orgId, user } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, { scope: "traces:read" });
    const { go, uid } = consent;
  describe("consent", () => {
    /** grantsIn counts the grants bound to memberships in the organization. */
    const grantsIn = (orgId: string) =>
      prisma.oAuthGrant.count({ where: { organizationMembership: { orgId } } });

    signInAs(null);
    const signedOut = await fetch(toServer(`/api/oauth/interaction/${uid}`), {
      redirect: "manual",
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
    signInAs(user.id);
    expect(signedOut.headers.get("location")).toBe(
      `/auth/sign-in?targetPath=${encodeURIComponent(`/api/oauth/interaction/${uid}`)}`,
    );

    const other = await createOrgProjectAndApiKey();
    expect(
      (
        await decide(consent, {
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
          organizationId: other.orgId,
          organizationId: orgId,
          scopes: ["traces:read"],
        })
      ).status,
    ).toBe(403);
        });

    const { redirectTo } = await (
      await decide(consent, { approve: false })
    ).json();
    const denied = new URL((await go(redirectTo)).headers.get("location")!);
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(denied.searchParams.get("state")).toBe("state-1");

    /** errorBackAtClient authorizes for MCP and follows the redirects back to the client, returning the error it gets. */
    const errorBackAtClient = async (scope: string) => {
      const go = browser();
      const { url } = authorizationUrl(client, {
        scope,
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
  });
});
