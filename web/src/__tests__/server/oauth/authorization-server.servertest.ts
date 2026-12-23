/** @vitest-environment node */
import { randomUUID } from "node:crypto";

import { Role, UnauthorizedError } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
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
  signInAs,
  toServer,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { type GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { authenticator } from "@/src/features/apiKey/authenticator";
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
import oidcRoute from "@/src/pages/api/oauth/[...oidc]";
import decisionRoute from "@/src/pages/api/oauth/interaction/[uid]/decision";
import detailsRoute from "@/src/pages/api/oauth/interaction/[uid]/details";
import interactionRoute from "@/src/pages/api/oauth/interaction/[uid]/index";
import mcpRoute from "@/src/pages/api/public/mcp/index";
import protectedResourceRoute from "@/src/pages/api/well-known/oauth-protected-resource";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

const TRACES = { scope: "traces:read", resource: getMcpResource() };

type Route = (req: NextApiRequest, res: NextApiResponse) => unknown;

const INTERACTION_STEPS: Record<string, Route> = {
  "": interactionRoute,
  "/details": detailsRoute,
  "/decision": decisionRoute,
};

const JSON_ROUTES: Record<string, Route> = {
  "/api/public/mcp": mcpRoute,
  "/api/well-known/oauth-protected-resource": protectedResourceRoute,
};

function jsonRouteFor(
  pathname: string,
): { route: Route; query: Record<string, string> } | null {
  return pathname in JSON_ROUTES
    ? { route: JSON_ROUTES[pathname], query: {} }
    : null;
}

// Client metadata documents, which the provider fetches with the global fetch;
// served for https://client.example, everything else passes through.
const documents = new Map<string, Record<string, unknown>>();
const realFetch = globalThis.fetch;

beforeAll(() => {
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

/** browser follows the authorization flow like a browser: it keeps cookies and returns redirects instead of following them. URLs on the issuer reach the test server. */
function browser() {
  const cookies = new Map<string, string>();
  return async (path: string, init: RequestInit = {}) => {
    const local = path.startsWith(getIssuer())
      ? path.slice(getIssuer().length)
      : path;
    const response = await fetch(new URL(local, baseUrl), {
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

type TestClient = { clientId: string; redirectUri: string };

/** documentClient is an MCP client known by its metadata document. */
function documentClient(): TestClient {
  return {
    clientId: publishDocument(),
    redirectUri: "http://127.0.0.1/callback",
  };
}

/** gatewayClient is the built-in AI gateway helper, on its default port. */
const gatewayClient: TestClient = {
  clientId: "langfuse-ai-gateway",
  redirectUri: "http://127.0.0.1:8976/callback",
};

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

/** tokenClient sends token and revocation requests as the public client. */
function tokenClient({ clientId }: TestClient) {
  const post = (path: string, params: Record<string, string>) =>
    fetch(`${baseUrl}/api/oauth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, client_id: clientId }),
    });
  return {
    token: (params: Record<string, string>) => post("token", params),
    revoke: (token: string) => post("revoke", { token }),
  };
}

/** openConsent has the signed-in user start authorizing a client, up to the consent page. */
async function openConsent(
  client: TestClient,
  {
    scope,
    resource,
    headers,
  }: { scope: string; resource?: string; headers?: Record<string, string> },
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
    { headers },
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
      const stored = JSON.stringify(grant);
      expect(stored).not.toContain(tokens.access_token);
      expect(stored).not.toContain(tokens.refresh_token);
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
});
