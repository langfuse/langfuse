/** @vitest-environment node */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";

import { Role, UnauthorizedError } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import type { env } from "@/src/env.mjs";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { type GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { generateClientCredentials } from "@/src/features/oauth/server/clients";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
  getMcpResourceMetadataUrl,
  hashOAuthCredential,
} from "@/src/features/oauth/server/config";
import {
  GATEWAY_SCOPE,
  groupScopes,
  presetLevel,
  scopesForLevels,
} from "@/src/features/oauth/scopes";
import { REFRESH_RETRY_GRACE_MS } from "@/src/features/oauth/server/prismaAdapter";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { authorize } from "@/src/features/rbac/authorize";
import adminClientRoute from "@/src/pages/api/admin/oauth-clients/[clientId]";
import adminClientsRoute from "@/src/pages/api/admin/oauth-clients/index";
import oidcRoute from "@/src/pages/api/oauth/[...oidc]";
import decisionRoute from "@/src/pages/api/oauth/interaction/[uid]/decision";
import detailsRoute from "@/src/pages/api/oauth/interaction/[uid]/details";
import interactionRoute from "@/src/pages/api/oauth/interaction/[uid]/index";
import mcpRoute from "@/src/pages/api/public/mcp/index";
import protectedResourceRoute from "@/src/pages/api/well-known/oauth-protected-resource";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const { mockGetServerAuthSession, ADMIN_API_KEY } = vi.hoisted(() => ({
  mockGetServerAuthSession: vi.fn(),
  ADMIN_API_KEY: "test-admin-api-key",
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
      ADMIN_API_KEY,
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      // So role changes and revocation show without waiting for a cache.
      LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: "false",
    },
  };
});

type Route = (req: NextApiRequest, res: NextApiResponse) => unknown;

const INTERACTION_STEPS: Record<string, Route> = {
  "": interactionRoute,
  "/details": detailsRoute,
  "/decision": decisionRoute,
};

const JSON_ROUTES: Record<string, Route> = {
  "/api/public/mcp": mcpRoute,
  "/api/admin/oauth-clients": adminClientsRoute,
  "/api/well-known/oauth-protected-resource": protectedResourceRoute,
};

function jsonRouteFor(
  pathname: string,
): { route: Route; query: Record<string, string> } | null {
  if (pathname in JSON_ROUTES) {
    return { route: JSON_ROUTES[pathname], query: {} };
  }
  const clientId = pathname.match(
    /^\/api\/admin\/oauth-clients\/([^/]+)$/,
  )?.[1];
  return clientId
    ? {
        route: adminClientRoute,
        query: { clientId: decodeURIComponent(clientId) },
      }
    : null;
}

// Serves the routes as Next.js would: interaction steps and JSON routes with a
// parsed body, everything else under /api/oauth unparsed.
let server: HttpServer;
let baseUrl: string;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const nextRes = Object.assign(res, {
      status: (code: number) => {
        res.statusCode = code;
        return nextRes;
      },
      json: (body: unknown) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(body));
        return nextRes;
      },
      redirect: (status: number, location: string) => {
        res.writeHead(status, { Location: location }).end();
        return nextRes;
      },
    }) as unknown as NextApiResponse;

    const interaction = url.pathname.match(
      /^\/api\/oauth\/interaction\/([^/]+)(|\/details|\/decision)$/,
    );
    const jsonRoute = interaction
      ? {
          route: INTERACTION_STEPS[interaction[2]],
          query: { uid: interaction[1] },
        }
      : jsonRouteFor(url.pathname);
    if (jsonRoute) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const nextReq = req as unknown as NextApiRequest;
      nextReq.query = {
        ...Object.fromEntries(
          [...new Set(url.searchParams.keys())].map((key) => {
            const values = url.searchParams.getAll(key);
            return [key, values.length > 1 ? values : values[0]];
          }),
        ),
        ...jsonRoute.query,
      };
      nextReq.body = raw ? JSON.parse(raw) : undefined;
      await jsonRoute.route(nextReq, nextRes);
      return;
    }
    const nextReq = req as unknown as NextApiRequest;
    nextReq.query = {
      ...Object.fromEntries(url.searchParams),
      oidc: url.pathname.replace(/^\/api\/oauth\//, "").split("/"),
    };
    await oidcRoute(nextReq, nextRes);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

/** browser follows the authorization flow like a browser: it keeps cookies and returns redirects instead of following them. */
function browser() {
  const cookies = new Map<string, string>();
  return async (path: string, init: RequestInit = {}) => {
    const response = await fetch(new URL(path, baseUrl), {
      ...init,
      redirect: "manual",
      headers: {
        ...init.headers,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const [name, value] = pair.split("=");
      if (header.toLowerCase().includes("expires=thu, 01 jan 1970")) {
        cookies.delete(name);
      } else {
        cookies.set(name, value);
      }
    }
    return response;
  };
}

const postJson = (body: Record<string, unknown>): RequestInit => ({
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: new URL(getIssuer()).origin,
  },
  body: JSON.stringify(body),
});

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

type TestClient = {
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
};

/** registerClient registers a client the way the admin API does, public unless asked otherwise. */
async function registerClient({
  allowedScopes,
  confidential = false,
  name = "Example tool",
  redirectUri = "http://127.0.0.1/callback",
}: {
  allowedScopes: string[];
  confidential?: boolean;
  name?: string;
  redirectUri?: string;
}): Promise<TestClient> {
  const { clientId, clientSecret } = generateClientCredentials(confidential);
  await prisma.oAuthClient.create({
    data: {
      clientId,
      registration: "ADMIN",
      name,
      clientSecretHash: clientSecret ? hashOAuthCredential(clientSecret) : null,
      redirectUris: [redirectUri],
      allowedScopes,
    },
  });
  return { clientId, clientSecret, redirectUri };
}

/** newMember creates a project in a new organization and a member of it, who is the signed-in user. */
async function newMember(role: Role = Role.MEMBER) {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  const user = await prisma.user.create({
    data: { email: `oauth-${randomUUID()}@example.com`, name: "OAuth User" },
  });
  await createOrgMembership(prisma, { orgId, userId: user.id, role });
  mockGetServerAuthSession.mockResolvedValue(
    createSession({ user: { id: user.id } }),
  );
  return { orgId, projectId, user };
}

/** tokenClient sends token and revocation requests as the client: with its secret, or its client_id if it has none. */
function tokenClient({ clientId, clientSecret }: TestClient) {
  const post = (path: string, params: Record<string, string>) =>
    fetch(`${baseUrl}/api/oauth/${path}`, {
      method: "POST",
      headers: {
        ...(clientSecret
          ? {
              authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
            }
          : {}),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(
        clientSecret ? params : { ...params, client_id: clientId },
      ),
    });
  return {
    token: (params: Record<string, string>) => post("token", params),
    revoke: (token: string) => post("revoke", { token }),
  };
}

/** openConsent has the signed-in user start authorizing a client, up to the consent page. */
async function openConsent(
  client: TestClient,
  { scope, resource }: { scope: string; resource?: string },
) {
  const verifier = randomBytes(32).toString("base64url");
  const go = browser();
  let response = await go(
    `/api/oauth/authorize?${new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      response_type: "code",
      scope,
      ...(resource ? { resource } : {}),
      state: "state-1",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    })}`,
  );
  // The provider hands the request over; signing in resumes it and it comes
  // back for consent, which the consent page shows.
  let location = response.headers.get("location")!;
  expect(location).toMatch(/^\/api\/oauth\/interaction\//);
  response = await go(location);
  response = await go(response.headers.get("location")!);
  location = response.headers.get("location")!;
  const uid = location.split("/").pop()!;
  response = await go(location);
  expect(response.headers.get("location")).toBe(`/oauth/consent/${uid}`);
  const view = await (await go(`/api/oauth/interaction/${uid}/details`)).json();
  return { go, uid, view, verifier };
}

/** scopesForPreset is what the consent page grants when the user sets every resource to one level. */
const scopesForPreset = (scopes: string[], preset: "read" | "write") => {
  const groups = groupScopes(scopes);
  return scopesForLevels(
    groups,
    Object.fromEntries(groups.map((g) => [g.key, presetLevel(g, preset)])),
  );
};

/** approve answers the consent and exchanges the code, as the client. */
async function approve(
  client: TestClient,
  consent: Awaited<ReturnType<typeof openConsent>>,
  decision: { organizationId: string; access: "read" | "write" },
) {
  const { go, uid, verifier, view } = consent;
  const { redirectTo } = await (
    await go(
      `/api/oauth/interaction/${uid}/decision`,
      postJson({
        approve: true,
        organizationId: decision.organizationId,
        scopes: scopesForPreset(view.scopes, decision.access),
      }),
    )
  ).json();
  const callback = new URL((await go(redirectTo)).headers.get("location")!);
  expect(`${callback.origin}${callback.pathname}`).toBe(client.redirectUri);
  expect(callback.searchParams.get("state")).toBe("state-1");
  expect(callback.searchParams.get("iss")).toBe(getIssuer());
  const exchange = () =>
    tokenClient(client).token({
      grant_type: "authorization_code",
      code: callback.searchParams.get("code")!,
      redirect_uri: client.redirectUri,
      code_verifier: verifier,
    });
  const tokens = await (await exchange()).json();
  expect(tokens.token_type).toBe("Bearer");
  return { tokens, exchange };
}

/** authenticateFor authenticates a token as the API serving `resource` would; without one, as the public API does. */
const authenticateFor = (token: string, resource?: string) =>
  authenticator.authenticate({
    headers: bearer(token),
    oauthResource: resource,
  });

const resolveAtGateway = (token: string) =>
  new GatewayApiKeyAuthenticator(prisma).authenticateKey({
    fastHashedSecretKey: hashOAuthCredential(token),
    apiFormat: "anthropic.messages",
  });

const initializeMcp = (headers: Record<string, string> = {}) =>
  fetch(`${baseUrl}/api/public/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "oauth-test", version: "1.0.0" },
      },
    }),
  });

describe("OAuth authorization server", () => {
  it("issues organization-bound MCP tokens within the client's scopes and the picked access level, stores only their hashes and rotates refresh tokens", async () => {
    const { orgId, user } = await newMember();
    const client = await registerClient({
      allowedScopes: ["traces:read", "traces:write", "prompts:read"],
    });
    const consent = await openConsent(client, {
      scope: "traces:read traces:write prompts:write",
      resource: getMcpResource(),
    });
    // prompts:write is not allowed for the client, so it is not asked for.
    expect(consent.view).toEqual({
      clientName: "Example tool",
      verified: false,
      clientHost: null,
      redirectTarget: "127.0.0.1",
      scopes: ["traces:read", "traces:write"],
    });

    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });
    expect(tokens).toMatchObject({ scope: "traces:read", expires_in: 900 });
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
      scopes: ["traces:read"],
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
    const client = await registerClient({
      allowedScopes: ["traces:read", "traces:write", "prompts:read"],
    });
    const consent = await openConsent(client, {
      scope: "traces:read traces:write",
      resource: getMcpResource(),
    });
    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "write",
    });

    const auth = await authenticateFor(tokens.access_token, getMcpResource());
    if (!auth.success) throw auth.error;
    const can = (action: "traces:create" | "prompts:read") =>
      authorize(
        auth.context,
        OrganizationId(orgId),
        action,
        ProjectId(projectId),
      ).success;
    expect(can("traces:create")).toBe(true);
    // The user could read prompts, the token was not granted it.
    expect(can("prompts:read")).toBe(false);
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

  it("issues gateway tokens that the AI gateway resolves as the user and nothing else accepts", async () => {
    const { orgId, user } = await newMember();
    const client = await registerClient({
      allowedScopes: ["gateway:invoke", "traces:read"],
      name: "Gateway tool",
    });
    const consent = await openConsent(client, { scope: "gateway:invoke" });
    expect(consent.view.scopes).toEqual(["gateway:invoke"]);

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
      apiKeyName: "Gateway tool (OAuth)",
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
      fetch(`${baseUrl}/api/well-known/oauth-protected-resource${path}`);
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
      await fetch(`${baseUrl}/api/oauth/.well-known/openid-configuration`)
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
        await fetch(`${baseUrl}/api/oauth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ redirect_uris: ["http://127.0.0.1/cb"] }),
        })
      ).status,
    ).toBe(404);
  });

  it("sends signed-out users to sign in, refuses organizations the user is not in, reports a denial and refuses to ask for nothing", async () => {
    await newMember();
    const client = await registerClient({ allowedScopes: ["traces:read"] });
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

    // Nothing the client may have is asked for: back to it, not to a consent page.
    const nothing = browser();
    let response = await nothing(
      `/api/oauth/authorize?${new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: client.redirectUri,
        response_type: "code",
        scope: "prompts:write",
        resource: getMcpResource(),
        state: "state-1",
        code_challenge: createHash("sha256").update("v").digest("base64url"),
        code_challenge_method: "S256",
      })}`,
    );
    let location = response.headers.get("location")!;
    while (location.includes("/api/oauth/")) {
      response = await nothing(location);
      location = response.headers.get("location")!;
    }
    expect(new URL(location).searchParams.get("error")).toBe("invalid_scope");
  });

  it("revokes the tokens issued from an authorization code that comes back", async () => {
    const { orgId } = await newMember();
    const client = await registerClient({ allowedScopes: ["traces:read"] });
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

  it("registers, lists, verifies and deletes clients through the admin API, ending their connections", async () => {
    const { orgId } = await newMember();
    const admin = (path: string, init: RequestInit = {}) =>
      fetch(`${baseUrl}/api/admin/oauth-clients${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${ADMIN_API_KEY}`,
          "content-type": "application/json",
        },
      });
    const create = (body: Record<string, unknown>) =>
      admin("", { method: "POST", body: JSON.stringify(body) });
    const redirectUri = "http://127.0.0.1/callback";

    expect(
      (
        await create({
          name: "Bad",
          redirectUris: [redirectUri],
          allowedScopes: ["everything:write"],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await create({
          name: "Bad",
          redirectUris: ["http://tool.example/callback"],
          allowedScopes: ["traces:read"],
        })
      ).status,
    ).toBe(400);

    const created = await create({
      name: "Admin tool",
      redirectUris: [redirectUri],
      allowedScopes: ["traces:read"],
    });
    expect(created.status).toBe(201);
    const registered = await created.json();
    expect(registered).toMatchObject({
      registration: "ADMIN",
      confidential: false,
      clientSecret: null,
    });
    const listed = await (await admin("")).json();
    expect(JSON.stringify(listed)).not.toContain("client_secret_hash");

    expect(
      (
        await admin(`/${registered.clientId}`, {
          method: "PATCH",
          body: JSON.stringify({ verified: true }),
        })
      ).status,
    ).toBe(200);
    const client = {
      clientId: registered.clientId,
      clientSecret: null,
      redirectUri,
    };
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    expect(consent.view.verified).toBe(true);
    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });

    expect(
      (await admin(`/${registered.clientId}`, { method: "DELETE" })).status,
    ).toBe(200);
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });
    expect(
      await prisma.oAuthClient.count({
        where: { clientId: registered.clientId },
      }),
    ).toBe(0);
  });

  it("lists only the user's own connections and lets only them disconnect one", async () => {
    const { orgId, projectId, user } = await newMember();
    const client = await registerClient({ allowedScopes: ["traces:read"] });
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    const { tokens } = await approve(client, consent, {
      organizationId: orgId,
      access: "read",
    });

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
      clientName: "Example tool",
      access: "read",
      organization: { id: orgId },
    });

    // Connections belong to the user: not even an admin sees or revokes them.
    const admin = await callerFor(Role.ADMIN);
    expect((await admin.oauthConnections.list()).connections).toEqual([]);
    await expect(
      admin.oauthConnections.revoke({ grantId: connection.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await owner.oauthConnections.revoke({ grantId: connection.id });
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });
  });

  describe("clients identified by a metadata document URL", () => {
    const documents = new Map<string, Record<string, unknown>>();
    const realFetch = globalThis.fetch;

    beforeAll(() => {
      // The provider fetches documents with the global fetch; serve them for
      // https://client.example and pass everything else through.
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        const document = documents.get(url);
        if (document) {
          return Promise.resolve(
            new Response(JSON.stringify(document), {
              status: 200,
              headers: {
                "content-type": "application/json",
                "cache-control": "max-age=60",
              },
            }),
          );
        }
        return realFetch(input, init);
      });
    });

    afterAll(() => {
      vi.mocked(globalThis.fetch).mockRestore();
    });

    /** publishDocument serves a client metadata document at a new URL, which is the client's ID. */
    function publishDocument(metadata: Record<string, unknown> = {}): string {
      const clientId = `https://client.example/${randomUUID()}/client.json`;
      documents.set(clientId, {
        client_id: clientId,
        client_name: "Example CIMD client",
        // Like Claude Code's: OAuth-only, so no application_type.
        redirect_uris: ["http://127.0.0.1/callback"],
        ...metadata,
      });
      return clientId;
    }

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
      );
      expect(response.headers.get("location")).toBeNull();
      return { status: response.status, body: await response.text() };
    }

    it("lets a client sign in without registering, names its host, caps it at the MCP scopes and records it on approval", async () => {
      const { orgId } = await newMember();
      const clientId = publishDocument({
        langfuse_allowed_scopes: ["llm_connections:write"],
      });
      const client = {
        clientId,
        clientSecret: null,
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
