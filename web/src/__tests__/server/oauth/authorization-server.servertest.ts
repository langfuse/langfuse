/** @vitest-environment node */
import { randomUUID } from "node:crypto";
import type { NextApiRequest } from "next";

import { Role, UnauthorizedError } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { env } from "@/src/env.mjs";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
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
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

const TRACES = { scope: "traces:read", resource: getMcpResource() };

/** whileOAuthServerOff runs a check with LANGFUSE_OAUTH_SERVER_ENABLED off. */
async function whileOAuthServerOff(check: () => Promise<void>) {
  const flags = env as { LANGFUSE_OAUTH_SERVER_ENABLED?: string };
  flags.LANGFUSE_OAUTH_SERVER_ENABLED = "false";
  try {
    await check();
  } finally {
    flags.LANGFUSE_OAUTH_SERVER_ENABLED = "true";
  }
}
const GATEWAY = { scope: GATEWAY_SCOPE };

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
        expires_in: 3600,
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

    it("are accepted at MCP and refused by the public API and the AI gateway", async () => {
      const { orgId } = await newMember();
      const tokens = await connect(documentClient(), TRACES, {
        organizationId: orgId,
      });

      expect(await mcpAccepts(tokens.access_token)).toBe(true);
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
      await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject(
        { status: 401 },
      );
    });

    it("are refused while the OAuth server is off", async () => {
      const { orgId } = await newMember();
      const tokens = await connect(documentClient(), TRACES, {
        organizationId: orgId,
      });

      await whileOAuthServerOff(async () => {
        expect(await mcpAccepts(tokens.access_token)).toBe(false);
      });
    });

    it("stop working when the user leaves the organization", async () => {
      const { orgId, user } = await newMember();
      const tokens = await connect(documentClient(), TRACES, {
        organizationId: orgId,
      });

      await deleteOrgMembership(prisma, { orgId, userId: user.id });

      expect(await mcpAccepts(tokens.access_token)).toBe(false);
    });
  });

  describe("AI gateway tokens", () => {
    it("are issued to the built-in gateway client without registration, and the gateway resolves them as the user", async () => {
      const { orgId, user } = await newMember();
      const consent = await openConsent(gatewayClient, GATEWAY);
      // Langfuse's own app, though a program on the device could pose as it.
      expect(consent.view).toMatchObject({
        clientName: "Langfuse AI gateway",
        trust: "langfuse",
        local: true,
        clientHost: null,
        scopes: [GATEWAY_SCOPE],
      });

      const callback = await approve(consent, { organizationId: orgId });
      const tokens = await (await redeem(consent, callback)).json();

      expect(tokens.scope).toBe(GATEWAY_SCOPE);
      expect(await resolveAtGateway(tokens.access_token)).toMatchObject({
        organizationId: orgId,
        userId: user.id,
        apiKeyName: "Langfuse AI gateway (OAuth)",
        keyAllowedModels: null,
      });
    });

    it("are accepted nowhere else: not at MCP, not for the gateway's MCP servers, and not as refresh tokens", async () => {
      const { orgId } = await newMember();
      const tokens = await connect(gatewayClient, GATEWAY, {
        organizationId: orgId,
      });

      expect(await mcpAccepts(tokens.access_token)).toBe(false);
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
      await expect(
        resolveAtGateway(tokens.refresh_token),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("stop working once the client revokes its refresh token", async () => {
      const { orgId } = await newMember();
      const tokens = await connect(gatewayClient, GATEWAY, {
        organizationId: orgId,
      });

      await tokenClient(gatewayClient).revoke(tokens.refresh_token);

      await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject(
        { status: 401 },
      );
    });

    it("stop working once the user leaves the organization, even when the gateway cached them", async () => {
      const { orgId, user } = await newMember();
      const tokens = await connect(gatewayClient, GATEWAY, {
        organizationId: orgId,
      });
      // Leaving deletes the tokens without evicting the gateway's cache.
      const context = await resolveAtGateway(tokens.access_token);
      const cachingGateway = new GatewayApiKeyAuthenticator(prisma, {
        resolveCache: {
          get: async () => context,
          invalidateApiKey: async () => {},
        } as unknown as GatewayResolveCache,
      });

      await deleteOrgMembership(prisma, { orgId, userId: user.id });

      await expect(
        cachingGateway.authenticateKey({
          fastHashedSecretKey: hashOAuthCredential(tokens.access_token),
          apiFormat: "anthropic.messages",
        }),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("are refused while the OAuth server is off, even when the gateway cached them", async () => {
      const { orgId } = await newMember();
      const tokens = await connect(gatewayClient, GATEWAY, {
        organizationId: orgId,
      });
      const context = await resolveAtGateway(tokens.access_token);
      const cachingGateway = new GatewayApiKeyAuthenticator(prisma, {
        resolveCache: {
          get: async () => context,
          invalidateApiKey: async () => {},
        } as unknown as GatewayResolveCache,
      });

      await whileOAuthServerOff(async () => {
        await expect(
          resolveAtGateway(tokens.access_token),
        ).rejects.toMatchObject({ status: 401 });
        await expect(
          cachingGateway.authenticateKey({
            fastHashedSecretKey: hashOAuthCredential(tokens.access_token),
            apiFormat: "anthropic.messages",
          }),
        ).rejects.toMatchObject({ status: 401 });
      });
    });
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
  });

  describe("authorized applications", () => {
    /** callerAs calls the tRPC API as a user with a role in the organization. */
    const callerAs = (
      userId: string,
      organization: { orgId: string; projectId: string; role: Role },
    ) =>
      appRouter.createCaller({
        ...createInnerTRPCContext({
          session: createSession({
            user: { id: userId },
            organizations: [
              {
                id: organization.orgId,
                role: organization.role,
                projects: [{ id: organization.projectId }],
              },
            ],
          }),
          headers: {},
        }),
        prisma,
      });

    it("lists one row per application and organization, with what its sign-ins may do", async () => {
      const { orgId, projectId, user } = await newMember();
      const client = documentClient();
      // Signing in again, say from another machine, adds a sign-in, not a row.
      await connect(client, TRACES, { organizationId: orgId });
      await connect(
        client,
        { scope: "prompts:read prompts:write", resource: getMcpResource() },
        { organizationId: orgId },
      );
      await connect(gatewayClient, GATEWAY, { organizationId: orgId });

      const { applications } = await callerAs(user.id, {
        orgId,
        projectId,
        role: Role.MEMBER,
      }).authorizedApplications.list();

      expect(applications).toHaveLength(2);
      expect(applications).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            clientName: "Example CIMD client",
            clientHost: "client.example",
            organization: expect.objectContaining({ id: orgId }),
            scopes: ["prompts:read", "prompts:write", "traces:read"],
          }),
          expect.objectContaining({
            clientName: "Langfuse AI gateway",
            clientHost: null,
            scopes: ["gateway:invoke"],
          }),
        ]),
      );
    });

    it("lists only applications that can still use a token", async () => {
      const { orgId, projectId, user } = await newMember();
      const member = callerAs(user.id, { orgId, projectId, role: Role.MEMBER });
      const listed = async () =>
        (await member.authorizedApplications.list()).applications.length;

      // Approved, but the application never exchanged its code.
      const consent = await openConsent(documentClient(), TRACES);
      const approval = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      });
      expect(approval.status).toBe(200);
      expect(await listed()).toBe(0);

      await connect(gatewayClient, GATEWAY, { organizationId: orgId });
      expect(await listed()).toBe(1);

      // Between uses only the refresh token is left.
      const tokensOf = (type?: "ACCESS") => ({
        type,
        grant: { organizationMembership: { orgId } },
      });
      const expired = { expiresAt: new Date(Date.now() - 1000) };
      await prisma.oAuthToken.updateMany({
        where: tokensOf("ACCESS"),
        data: expired,
      });
      expect(await listed()).toBe(1);

      await prisma.oAuthToken.updateMany({ where: tokensOf(), data: expired });
      expect(await listed()).toBe(0);
    });

    it("lets only the user revoke an application, which ends every sign-in to it", async () => {
      const { orgId, projectId, user } = await newMember();
      const client = documentClient();
      const signIns = [
        await connect(client, TRACES, { organizationId: orgId }),
        await connect(client, TRACES, { organizationId: orgId }),
      ];
      const owner = callerAs(user.id, { orgId, projectId, role: Role.MEMBER });
      const [application] = (await owner.authorizedApplications.list())
        .applications;
      const target = {
        applicationId: application.applicationId,
        organizationId: orgId,
      };
      const admin = await prisma.user.create({
        data: { email: `oauth-${randomUUID()}@example.com` },
      });
      await createOrgMembership(prisma, {
        orgId,
        userId: admin.id,
        role: Role.ADMIN,
      });
      const asAdmin = callerAs(admin.id, {
        orgId,
        projectId,
        role: Role.ADMIN,
      });

      // Authorizations belong to the user: not even an admin sees or revokes them.
      expect(
        (await asAdmin.authorizedApplications.list()).applications,
      ).toEqual([]);
      await expect(
        asAdmin.authorizedApplications.revoke(target),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await owner.authorizedApplications.revoke(target);

      for (const { access_token } of signIns) {
        expect(await mcpAccepts(access_token)).toBe(false);
      }
      expect((await owner.authorizedApplications.list()).applications).toEqual(
        [],
      );
    });

    it("revokes an application in one organization and keeps it in the others", async () => {
      const { orgId, projectId, user } = await newMember();
      const other = await createOrgProjectAndApiKey();
      await createOrgMembership(prisma, {
        orgId: other.orgId,
        userId: user.id,
        role: Role.MEMBER,
      });
      const client = documentClient();
      await connect(client, TRACES, { organizationId: orgId });
      const kept = await connect(client, TRACES, {
        organizationId: other.orgId,
      });
      const owner = callerAs(user.id, { orgId, projectId, role: Role.MEMBER });
      const [application] = (await owner.authorizedApplications.list())
        .applications;

      await owner.authorizedApplications.revoke({
        applicationId: application.applicationId,
        organizationId: orgId,
      });

      expect((await owner.authorizedApplications.list()).applications).toEqual([
        expect.objectContaining({
          organization: expect.objectContaining({ id: other.orgId }),
        }),
      ]);
      expect(await mcpAccepts(kept.access_token)).toBe(true);
    });
  });
});
