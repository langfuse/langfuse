/** @vitest-environment node */
import { createHash, randomUUID } from "node:crypto";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import type { NextApiRequest } from "next";

import { Role, UnauthorizedError } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import {
  approve,
  authenticateFor,
  bearer,
  browser,
  documentClient,
  gatewayClient,
  initializeMcp,
  newMember,
  openConsent,
  postJson,
  publishDocument,
  resolveAtGateway,
  signInAs,
  toServer,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { type GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
  getMcpResourceMetadataUrl,
  hashOAuthCredential,
} from "@/src/features/oauth/server/config";
import { REFRESH_RETRY_GRACE_MS } from "@/src/features/oauth/server/prismaAdapter";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { authorize } from "@/src/features/rbac/authorize";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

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
    // Langfuse's own client is verified, though its callback is local.
    expect(consent.view).toMatchObject({
      clientName: "Langfuse AI gateway",
      verified: true,
      local: true,
      clientHost: null,
      scopes: ["gateway:invoke"],
    });

    // The user must be in the organization.
    const other = await createOrgProjectAndApiKey();
    const decide = (organizationId: string) =>
      consent.go(
        `/api/oauth/interaction/${consent.uid}/decision`,
        postJson({ approve: true, organizationId, scopes: [GATEWAY_SCOPE] }),
      );
    expect((await decide(other.orgId)).status).toBe(403);

    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });
    expect(tokens.scope).toBe("gateway:invoke");
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });

    expect(await resolveAtGateway(tokens.access_token)).toMatchObject({
      organizationId: orgId,
      userId: user.id,
      apiKeyName: "Langfuse AI gateway (OAuth)",
      keyAllowedModels: null,
    });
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
    const second = await approve(
      client,
      await openConsent(client, { scope: "gateway:invoke" }),
      { organizationId: orgId, access: "read" },
    );
    const context = await resolveAtGateway(second.tokens.access_token);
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
        fastHashedSecretKey: hashOAuthCredential(second.tokens.access_token),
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
      (await initializeMcp(bearer("lf_oat_unknown"))).headers.get(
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
    const { go, uid } = await openConsent(client, { scope: "traces:read" });

    signInAs(null);
    const signedOut = await fetch(toServer(`/api/oauth/interaction/${uid}`), {
      redirect: "manual",
    });
    signInAs(user.id);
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
        }),
      );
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
      });
      return appRouter.createCaller({
        ...createInnerTRPCContext({ session, headers: {} }),
        prisma,
      });
    };

    const owner = await callerFor(Role.MEMBER, user.id);
    const mine = await owner.oauthConnections.list();
    expect(mine.connections).toHaveLength(1);
    const [connection] = mine.connections;
    expect(connection).toMatchObject({
      clientName: "Example CIMD client",
      organization: { id: orgId },
      signIns: 2,
      permissions: [
        { label: "Traces and sessions", level: "read" },
        { label: "Prompts", level: "write" },
      ],
    });
    const target = {
      applicationId: connection.applicationId,
      organizationId: orgId,
    };

    // Connections belong to the user: not even an admin sees or revokes them.
    const admin = await callerFor(Role.ADMIN);
    expect((await admin.oauthConnections.list()).connections).toEqual([]);
    await expect(admin.oauthConnections.revoke(target)).rejects.toMatchObject({
      code: "NOT_FOUND",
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
      const response = await fetch(
        toServer(
          `/api/oauth/authorize?${new URLSearchParams({
            client_id: clientId,
            redirect_uri: redirectUri,
            response_type: "code",
            scope: "prompts:read",
            resource: getMcpResource(),
            code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            code_challenge_method: "S256",
          })}`,
        ),
        { redirect: "manual" },
      );
      expect(response.headers.get("location")).toBeNull();
      return { status: response.status, body: await response.text() };
    }

    it("lets a client sign in without registering, names its host, caps it at the MCP scopes and records it on approval", async () => {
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

    it("refuses documents with callbacks that are neither https nor loopback", async () => {
      for (const redirectUri of [
        "http://attacker.example/callback",
        "com.example.app:/callback",
      ]) {
        const clientId = publishDocument({ redirect_uris: [redirectUri] });
        expect((await authorizeError(clientId, redirectUri)).status).toBe(400);
      }
    });

    it("does not connect to internal addresses to fetch a document", async () => {
      let connections = 0;
      const listener = createNetServer((socket) => {
        connections++;
        socket.destroy();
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
