/** @vitest-environment node */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";

import {
  ForbiddenError,
  LangfuseNotFoundError,
  Role,
  UnauthorizedError,
} from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import type { env } from "@/src/env.mjs";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import {
  generateOAuthApplicationCredentials,
  hashClientSecret,
} from "@/src/features/oauth/server/applications";
import { tokenRecordId } from "@/src/features/oauth/server/prismaAdapter";
import {
  getApiResource,
  getGatewayResource,
  getIssuer,
  getMcpResource,
  getMcpResourceMetadataUrl,
} from "@/src/features/oauth/server/config";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import adminApplicationRoute from "@/src/pages/api/admin/oauth-applications/[clientId]";
import adminApplicationsRoute from "@/src/pages/api/admin/oauth-applications/index";
import mcpRoute from "@/src/pages/api/public/mcp/index";
import oidcRoute from "@/src/pages/api/oauth/[...oidc]";
import registerRoute from "@/src/pages/api/oauth/register";
import decisionRoute from "@/src/pages/api/oauth/interaction/[uid]/decision";
import detailsRoute from "@/src/pages/api/oauth/interaction/[uid]/details";
import interactionRoute from "@/src/pages/api/oauth/interaction/[uid]/index";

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
      ADMIN_API_KEY: ADMIN_API_KEY,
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
  "/api/oauth/register": registerRoute,
  "/api/public/mcp": mcpRoute,
  "/api/admin/oauth-applications": adminApplicationsRoute,
};

function jsonRouteFor(
  pathname: string,
): { route: Route; query: Record<string, string> } | null {
  if (pathname in JSON_ROUTES) {
    return { route: JSON_ROUTES[pathname], query: {} };
  }
  const clientId = pathname.match(
    /^\/api\/admin\/oauth-applications\/([^/]+)$/,
  )?.[1];
  return clientId
    ? { route: adminApplicationRoute, query: { clientId } }
    : null;
}

// Serves the routes as Next.js would: /api/oauth/interaction/<uid>[/<step>]
// with a parsed JSON body, everything else under /api/oauth unparsed.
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
    if (interaction) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const nextReq = req as unknown as NextApiRequest;
      nextReq.query = { uid: interaction[1] };
      nextReq.body = raw ? JSON.parse(raw) : undefined;
      await INTERACTION_STEPS[interaction[2]](nextReq, nextRes);
      return;
    }
    const jsonRoute = jsonRouteFor(url.pathname);
    if (jsonRoute) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const nextReq = req as unknown as NextApiRequest;
      // As Next.js does, the query string and the path parameters are merged.
      nextReq.query = {
        ...Object.fromEntries(url.searchParams),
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

type TestClient = {
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
};

/** registerExampleApp registers a confidential application allowed traces:read and prompts:read. */
async function registerExampleApp(): Promise<TestClient> {
  const { clientId, clientSecret } = generateOAuthApplicationCredentials(true);
  const redirectUri = "https://app.example.com/callback";
  await prisma.oAuthApplication.create({
    data: {
      clientId,
      clientSecretHash: await hashClientSecret(clientSecret!),
      name: "Example app",
      redirectUris: [redirectUri],
      scopes: ["traces:read", "prompts:read"],
    },
  });
  return { clientId, clientSecret, redirectUri };
}

describe("OAuth authorization server", () => {
  type ConnectOptions = {
    client?: TestClient;
    scope?: string;
    resource?: string;
  };

  /**
   * openConsent has a member of a new project start authorizing a client, by
   * default the example app asking for traces:read and traces:write, up to the
   * consent page.
   */
  async function openConsent({
    client,
    scope = "openid email traces:read traces:write",
    resource,
  }: ConnectOptions = {}) {
    const { orgId, projectId } = await createOrgProjectAndApiKey();
    const user = await prisma.user.create({
      data: { email: `oauth-${randomUUID()}@example.com`, name: "OAuth User" },
    });
    await createOrgMembership(prisma, {
      orgId,
      userId: user.id,
      role: Role.MEMBER,
    });
    mockGetServerAuthSession.mockResolvedValue(
      createSession({ user: { id: user.id } }),
    );

    const { clientId, clientSecret, redirectUri } =
      client ?? (await registerExampleApp());
    const basicAuth = clientSecret
      ? `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`
      : undefined;
    const tokenRequest = (params: Record<string, string>) =>
      fetch(`${baseUrl}/api/oauth/token`, {
        method: "POST",
        headers: {
          ...(basicAuth ? { authorization: basicAuth } : {}),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(
          basicAuth ? params : { ...params, client_id: clientId },
        ),
      });

    const verifier = randomBytes(32).toString("base64url");
    const go = browser();
    let response = await go(
      `/api/oauth/authorize?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope,
        ...(resource ? { resource } : {}),
        state: "state-1",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      })}`,
    );

    // The provider hands the request over; signing in resumes it and it
    // comes back for consent, which the consent page shows.
    let location = response.headers.get("location")!;
    expect(location).toMatch(/^\/api\/oauth\/interaction\//);
    response = await go(location);
    response = await go(response.headers.get("location")!);
    location = response.headers.get("location")!;
    const uid = location.split("/").pop()!;
    response = await go(location);
    expect(response.headers.get("location")).toBe(`/oauth/consent/${uid}`);

    const view = await (
      await go(`/api/oauth/interaction/${uid}/details`)
    ).json();
    return {
      go,
      uid,
      view,
      orgId,
      projectId,
      user,
      clientId,
      redirectUri,
      verifier,
      basicAuth,
      tokenRequest,
    };
  }

  /** connect approves the consent for the user's organization and exchanges the code. */
  async function connect(options: ConnectOptions = {}) {
    const consent = await openConsent(options);
    const { go, uid, orgId, redirectUri, verifier, tokenRequest } = consent;

    // The consent page navigates to the URL the decision returns.
    const { redirectTo } = await (
      await go(
        `/api/oauth/interaction/${uid}/decision`,
        postJson({ approve: true, organizationId: orgId }),
      )
    ).json();
    const response = await go(redirectTo);

    const callback = new URL(response.headers.get("location")!);
    expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("state-1");

    const tokens = await (
      await tokenRequest({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code")!,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      })
    ).json();
    expect(tokens.token_type).toBe("Bearer");
    return { ...consent, tokens };
  }

  it("issues organization-bound tokens limited to the application's scopes through the authorization code flow", async () => {
    const { view, orgId, user, clientId, basicAuth, tokenRequest, tokens } =
      await connect();
    expect(view).toMatchObject({
      clientName: "Example app",
      oidcScopes: ["openid", "email"],
      apiScopes: ["traces:read"],
      needsOrganization: true,
    });
    expect(tokens.scope).toBe("traces:read");
    expect(tokens.id_token).toEqual(expect.any(String));

    const introspection = await (
      await fetch(`${baseUrl}/api/oauth/introspect`, {
        method: "POST",
        headers: {
          authorization: basicAuth!,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token: tokens.access_token }),
      })
    ).json();
    expect(introspection).toMatchObject({
      active: true,
      client_id: clientId,
      sub: user.id,
      aud: getApiResource(),
      scope: "traces:read",
      langfuse_org_id: orgId,
    });
    expect(introspection).not.toHaveProperty("langfuse_project_id");

    // Another application holding the token learns nothing about it.
    const other = await registerExampleApp();
    const otherIntrospection = await (
      await fetch(`${baseUrl}/api/oauth/introspect`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${other.clientId}:${other.clientSecret}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token: tokens.access_token }),
      })
    ).json();
    expect(otherIntrospection).toEqual({ active: false });

    // The database holds no usable token.
    const stored = await prisma.oidcProviderRecord.findMany({
      where: { grantId: { not: null } },
      select: { id: true, payload: true },
    });
    const storedText = JSON.stringify(stored);
    expect(storedText).not.toContain(tokens.access_token);
    expect(storedText).not.toContain(tokens.refresh_token);

    const refreshed = await (
      await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      })
    ).json();
    expect(refreshed.access_token).toEqual(expect.any(String));
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    // Replaying a used refresh token ends the grant, on the audit log.
    const { grantId } = await prisma.oAuthGrantOrganization.findFirstOrThrow({
      where: { userId: user.id },
    });
    const replay = await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect((await replay.json()).error).toBe("invalid_grant");
    expect(
      await prisma.auditLog.findFirst({
        where: { resourceType: "oauthGrant", resourceId: grantId },
        orderBy: { createdAt: "desc" },
      }),
    ).toMatchObject({ action: "delete", orgId, userId: user.id });
  });

  it("keeps tokens working after the browser session that approved them ends", async () => {
    const { user, tokenRequest, tokens } = await connect();
    await prisma.oidcProviderRecord.deleteMany({
      where: {
        model: "Session",
        payload: { path: ["accountId"], equals: user.id },
      },
    });

    const refreshed = await (
      await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      })
    ).json();
    expect(refreshed.access_token).toEqual(expect.any(String));
  });

  it("accepts its access tokens on the public API for the organization's projects, within their scopes and the user's current role", async () => {
    const { orgId, projectId, user, basicAuth, tokens } = await connect();
    expect(tokens.access_token).toMatch(/^lf_oat_/);
    const authorizeAs = (
      action: "traces:read" | "traces:create" | "prompts:read",
      target: string | null = projectId,
    ) =>
      enforceAuth({
        req: {
          headers: {
            authorization: `Bearer ${tokens.access_token}`,
            ...(target ? { "langfuse-project-id": target } : {}),
          },
          query: {},
          url: "/api/public/traces",
        } as unknown as NextApiRequest,
        action,
      });

    expect(await authorizeAs("traces:read")).toMatchObject({
      success: true,
      scope: { orgId, projectId },
    });
    // The token covers the organization: any of its projects can be named.
    const second = await prisma.project.create({
      data: { name: "Second project", orgId },
    });
    expect(await authorizeAs("traces:read", second.id)).toMatchObject({
      success: true,
      scope: { orgId, projectId: second.id },
    });
    // Without a project the answer says how to name one. Project names need
    // project:read, which this token was not granted.
    const unnamed = await authorizeAs("traces:read", null);
    expect(unnamed).toMatchObject({
      success: false,
      error: expect.any(ForbiddenError),
    });
    const unnamedMessage = !unnamed.success && unnamed.error.message;
    expect(unnamedMessage).toContain("'projectId' query parameter");
    expect(unnamedMessage).not.toContain(second.id);
    // A project of another organization is out of reach.
    const foreign = await createOrgProjectAndApiKey();
    expect(await authorizeAs("traces:read", foreign.projectId)).toMatchObject({
      success: false,
      error: expect.any(LangfuseNotFoundError),
    });
    // traces:write was not allowed for the application, prompts:read was not requested.
    expect((await authorizeAs("traces:create")).success).toBe(false);
    expect((await authorizeAs("prompts:read")).success).toBe(false);

    await deleteOrgMembership(prisma, { orgId, userId: user.id });
    expect((await authorizeAs("traces:read")).success).toBe(false);

    await fetch(`${baseUrl}/api/oauth/revoke`, {
      method: "POST",
      headers: {
        authorization: basicAuth!,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token: tokens.access_token }),
    });
    expect(await authorizeAs("traces:read")).toMatchObject({
      success: false,
      error: expect.any(UnauthorizedError),
    });
  });

  it("lets MCP clients discover the server, register themselves and get tokens that only work at the MCP endpoint", async () => {
    const initializeMcp = (authorization?: string, query = "") =>
      fetch(`${baseUrl}/api/public/mcp${query}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(authorization ? { authorization } : {}),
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
    const unauthenticated = await initializeMcp();
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("www-authenticate")).toContain(
      `Bearer resource_metadata="${getMcpResourceMetadataUrl()}"`,
    );
    // A rejected token is told so in OAuth terms, so the client signs in again.
    const unknownToken = await initializeMcp("Bearer lf_oat_unknown");
    expect(unknownToken.status).toBe(401);
    expect(unknownToken.headers.get("www-authenticate")).toContain(
      'Bearer error="invalid_token"',
    );

    // Discovery may be cached, so a forwarded host must not reach its URLs.
    const discovery = await (
      await fetch(`${baseUrl}/api/oauth/.well-known/openid-configuration`, {
        headers: { "x-forwarded-host": "attacker.example" },
      })
    ).json();
    for (const key of ["token_endpoint", "registration_endpoint", "jwks_uri"]) {
      expect(new URL(discovery[key]).origin).toBe(new URL(getIssuer()).origin);
    }
    const registrationPath = new URL(discovery.registration_endpoint).pathname;
    expect(registrationPath).toBe("/api/oauth/register");
    const register = (redirectUris: string[]) =>
      fetch(`${baseUrl}${registrationPath}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Example MCP client",
          redirect_uris: redirectUris,
          token_endpoint_auth_method: "client_secret_basic",
        }),
      });
    // Codes may not go to a website: not an arbitrary host, not another page of
    // a hosted client, not a page that forwards them, not through a scheme
    // that opens the URL in a browser.
    for (const redirectUri of [
      "https://attacker.example/callback",
      "https://claude.ai/attacker-readable-page",
      "https://vscode.dev/redirect",
      "microsoft-edge:https://attacker.example/callback",
      "googlechromes://attacker.example/callback",
    ]) {
      expect((await register([redirectUri])).status).toBe(400);
    }
    const registration = await register(["http://127.0.0.1/callback"]);
    expect(registration.status).toBe(201);
    const registered = await registration.json();
    expect(registered.token_endpoint_auth_method).toBe("none");
    expect(registered.client_secret).toBeUndefined();

    // Loopback callbacks may use any port.
    const { tokens, projectId } = await connect({
      client: {
        clientId: registered.client_id,
        clientSecret: null,
        redirectUri: "http://127.0.0.1:53682/callback",
      },
      scope: "project:read prompts:read",
      resource: getMcpResource(),
    });
    // The token covers the organization: the server URL may pin a project.
    const bearer = `Bearer ${tokens.access_token}`;
    expect(
      (await initializeMcp(bearer, `?projectId=${projectId}`)).status,
    ).toBe(200);
    const foreign = await createOrgProjectAndApiKey();
    expect(
      (await initializeMcp(bearer, `?projectId=${foreign.projectId}`)).status,
    ).toBe(404);

    // Without a pin, each tool call names its project.
    expect((await initializeMcp(bearer)).status).toBe(200);
    const callMcp = async (method: string, params: unknown) => {
      const response = await fetch(`${baseUrl}/api/public/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
          authorization: bearer,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params }),
      });
      const text = await response.text();
      const data = text.startsWith("{")
        ? text
        : (
            text.split("\n").find((line) => line.startsWith("data: ")) ?? ""
          ).slice("data: ".length);
      return JSON.parse(data);
    };
    const { result: listed } = await callMcp("tools/list", {});
    const listPrompts = listed.tools.find(
      (tool: { name: string }) => tool.name === "listPrompts",
    );
    expect(listPrompts.inputSchema.properties.projectId).toBeDefined();
    const { result: projects } = await callMcp("tools/call", {
      name: "listProjects",
      arguments: {},
    });
    expect(JSON.parse(projects.content[0].text).projects).toEqual([
      expect.objectContaining({ id: projectId }),
    ]);
    const { result: prompts } = await callMcp("tools/call", {
      name: "listPrompts",
      arguments: { projectId, limit: 1 },
    });
    expect(prompts.isError).toBeFalsy();
    // The user can use only this project, so a call may leave it out.
    const { result: defaulted } = await callMcp("tools/call", {
      name: "listPrompts",
      arguments: { limit: 1 },
    });
    expect(defaulted.isError).toBeFalsy();
    const { error: foreignCall } = await callMcp("tools/call", {
      name: "listPrompts",
      arguments: { projectId: foreign.projectId, limit: 1 },
    });
    expect(foreignCall.message).toContain("Project not found");
    expect(
      await enforceAuth({
        req: {
          headers: { authorization: `Bearer ${tokens.access_token}` },
          query: {},
          url: "/api/public/prompts",
        } as unknown as NextApiRequest,
        action: "prompts:read",
      }),
    ).toMatchObject({
      success: false,
      error: expect.any(UnauthorizedError),
    });
  });

  it("issues organization-bound gateway tokens that the AI gateway resolves as the user, and nothing else accepts", async () => {
    const { clientId, clientSecret } =
      generateOAuthApplicationCredentials(true);
    const redirectUri = "https://app.example.com/callback";
    await prisma.oAuthApplication.create({
      data: {
        clientId,
        clientSecretHash: await hashClientSecret(clientSecret!),
        name: "Gateway app",
        redirectUris: [redirectUri],
        scopes: ["gateway:invoke", "traces:read"],
      },
    });
    const client = { clientId, clientSecret, redirectUri };
    const { go, uid, view, orgId, user, verifier, tokenRequest } =
      await openConsent({ client, scope: "openid gateway:invoke" });
    expect(view).toMatchObject({
      apiScopes: ["gateway:invoke"],
      needsOrganization: true,
    });

    // The gateway needs an organization, and one the user is in.
    const decide = (body: Record<string, unknown>) =>
      go(`/api/oauth/interaction/${uid}/decision`, postJson(body));
    expect((await decide({ approve: true })).status).toBe(403);
    const other = await createOrgProjectAndApiKey();
    expect(
      (await decide({ approve: true, organizationId: other.orgId })).status,
    ).toBe(403);

    const { redirectTo } = await (
      await decide({ approve: true, organizationId: orgId })
    ).json();
    const callback = new URL((await go(redirectTo)).headers.get("location")!);
    const tokens = await (
      await tokenRequest({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code")!,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      })
    ).json();
    expect(tokens.scope).toBe("gateway:invoke");

    const basicAuth = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
    const introspection = await (
      await fetch(`${baseUrl}/api/oauth/introspect`, {
        method: "POST",
        headers: {
          authorization: basicAuth,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token: tokens.access_token }),
      })
    ).json();
    expect(introspection).toMatchObject({
      active: true,
      aud: getGatewayResource(),
      scope: "gateway:invoke",
      langfuse_org_id: orgId,
    });
    expect(introspection).not.toHaveProperty("langfuse_project_id");

    // The public API refuses a gateway token.
    expect(
      await enforceAuth({
        req: {
          headers: { authorization: `Bearer ${tokens.access_token}` },
          query: {},
          url: "/api/public/traces",
        } as unknown as NextApiRequest,
        action: "traces:read",
      }),
    ).toMatchObject({ success: false, error: expect.any(UnauthorizedError) });

    // The gateway only ever sends the credential's hash.
    const resolveAs = (token: string) =>
      new GatewayApiKeyAuthenticator(prisma).authenticateKey({
        fastHashedSecretKey: tokenRecordId(token),
        apiFormat: "anthropic.messages",
      });
    expect(await resolveAs(tokens.access_token)).toMatchObject({
      organizationId: orgId,
      userId: user.id,
      apiKeyName: "Gateway app (OAuth)",
      keyAllowedModels: null,
    });
    // Refresh tokens and unknown values are not credentials for the gateway.
    await expect(resolveAs(tokens.refresh_token)).rejects.toMatchObject({
      status: 401,
    });

    // The token acts with the user's current role.
    await deleteOrgMembership(prisma, { orgId, userId: user.id });
    await expect(resolveAs(tokens.access_token)).rejects.toMatchObject({
      status: 403,
    });
    await createOrgMembership(prisma, {
      orgId,
      userId: user.id,
      role: Role.MEMBER,
    });
    expect(await resolveAs(tokens.access_token)).toMatchObject({
      userId: user.id,
    });

    await fetch(`${baseUrl}/api/oauth/revoke`, {
      method: "POST",
      headers: {
        authorization: basicAuth,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token: tokens.refresh_token }),
    });
    await expect(resolveAs(tokens.access_token)).rejects.toMatchObject({
      status: 401,
    });
  });

  it("does not let the gateway resolve a token issued for the API", async () => {
    const { tokens } = await connect();
    await expect(
      new GatewayApiKeyAuthenticator(prisma).authenticateKey({
        fastHashedSecretKey: tokenRecordId(tokens.access_token),
        apiFormat: "anthropic.messages",
      }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("sends signed-out users to sign in, refuses organizations the user is not in and reports a denial to the client", async () => {
    const { go, uid, redirectUri } = await openConsent();

    mockGetServerAuthSession.mockResolvedValueOnce(null);
    const signedOut = await fetch(`${baseUrl}/api/oauth/interaction/${uid}`, {
      redirect: "manual",
    });
    expect(signedOut.headers.get("location")).toBe(
      `/auth/sign-in?targetPath=${encodeURIComponent(`/api/oauth/interaction/${uid}`)}`,
    );

    const other = await createOrgProjectAndApiKey();
    const forbidden = await go(
      `/api/oauth/interaction/${uid}/decision`,
      postJson({ approve: true, organizationId: other.orgId }),
    );
    expect(forbidden.status).toBe(403);

    const { redirectTo } = await (
      await go(
        `/api/oauth/interaction/${uid}/decision`,
        postJson({ approve: false }),
      )
    ).json();
    const callback = new URL((await go(redirectTo)).headers.get("location")!);
    expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.get("state")).toBe("state-1");
  });

  it("answers invalid_scope instead of asking to approve nothing", async () => {
    const user = await prisma.user.create({
      data: { email: `oauth-${randomUUID()}@example.com` },
    });
    mockGetServerAuthSession.mockResolvedValue(
      createSession({ user: { id: user.id } }),
    );
    // A public app always gets the consent prompt; it may not have
    // prompts:write, so nothing is left to grant.
    const { clientId } = generateOAuthApplicationCredentials(false);
    const redirectUri = "http://127.0.0.1/callback";
    await prisma.oAuthApplication.create({
      data: {
        clientId,
        name: "Public app",
        redirectUris: [redirectUri],
        scopes: ["traces:read"],
      },
    });
    const go = browser();
    let response = await go(
      `/api/oauth/authorize?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "prompts:write",
        state: "state-1",
        code_challenge: createHash("sha256")
          .update(randomBytes(32).toString("base64url"))
          .digest("base64url"),
        code_challenge_method: "S256",
      })}`,
    );
    let location = response.headers.get("location")!;
    while (
      location.startsWith("/api/oauth/") ||
      location.includes("/api/oauth/authorize/")
    ) {
      response = await go(location);
      location = response.headers.get("location")!;
    }
    // Back at the application, not on a consent page with nothing on it.
    expect(location).toMatch(new RegExp(`^${redirectUri}\\?`));
    const callback = new URL(location);
    expect(callback.searchParams.get("error")).toBe("invalid_scope");
    expect(callback.searchParams.get("state")).toBe("state-1");
  });

  it("registers, lists and deletes applications through the admin API", async () => {
    const admin = (path: string, init: RequestInit = {}) =>
      fetch(`${baseUrl}/api/admin/oauth-applications${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${ADMIN_API_KEY}`,
          "content-type": "application/json",
        },
      });
    const create = (body: Record<string, unknown>) =>
      admin("", { method: "POST", body: JSON.stringify(body) });

    expect(
      (
        await create({
          name: "Bad app",
          redirectUris: ["https://app.example.com/callback"],
          scopes: ["everything:write"],
        })
      ).status,
    ).toBe(400);
    // Codes must not travel over plain http outside loopback.
    expect(
      (
        await create({
          name: "Plain http app",
          redirectUris: ["http://app.example.com/callback"],
        })
      ).status,
    ).toBe(400);

    const created = await create({
      name: "Admin registered app",
      redirectUris: ["https://app.example.com/callback"],
      scopes: ["traces:read"],
    });
    expect(created.status).toBe(201);
    const application = await created.json();
    expect(application.clientSecret).toMatch(/^lf_oauth_secret_/);

    const listed = await (await admin("")).json();
    expect(
      listed.data.find(
        (app: { clientId: string }) => app.clientId === application.clientId,
      ),
    ).toEqual({
      clientId: application.clientId,
      name: "Admin registered app",
      redirectUris: ["https://app.example.com/callback"],
      scopes: ["traces:read"],
      confidential: true,
      firstParty: false,
      createdAt: expect.any(String),
    });

    const { tokens, projectId } = await connect({
      client: {
        clientId: application.clientId,
        clientSecret: application.clientSecret,
        redirectUri: "https://app.example.com/callback",
      },
      scope: "traces:read",
    });
    const authorizeTraces = () =>
      enforceAuth({
        req: {
          headers: {
            authorization: `Bearer ${tokens.access_token}`,
            "langfuse-project-id": projectId,
          },
          query: {},
          url: "/api/public/traces",
        } as unknown as NextApiRequest,
        action: "traces:read",
      });
    expect((await authorizeTraces()).success).toBe(true);

    expect(
      (await admin(`/${application.clientId}`, { method: "DELETE" })).status,
    ).toBe(200);
    expect(await authorizeTraces()).toMatchObject({
      success: false,
      error: expect.any(UnauthorizedError),
    });
  });

  it("marks an application as verified on the consent page once an admin flags it first-party", async () => {
    const redirectUri = "https://first-party.example.com/callback";
    const admin = (path: string, method: string, body: unknown) =>
      fetch(`${baseUrl}/api/admin/oauth-applications${path}`, {
        method,
        body: JSON.stringify(body),
        headers: {
          authorization: `Bearer ${ADMIN_API_KEY}`,
          "content-type": "application/json",
        },
      });
    const created = await admin("", "POST", {
      name: "Langfuse CLI",
      redirectUris: [redirectUri],
      scopes: ["traces:read"],
    });
    const application = await created.json();
    expect(application.firstParty).toBe(false);
    const client = {
      clientId: application.clientId,
      clientSecret: application.clientSecret,
      redirectUri,
    };

    const before = await openConsent({ client, scope: "traces:read" });
    expect(before.view.firstParty).toBe(false);

    const flagged = await admin(`/${application.clientId}`, "PATCH", {
      firstParty: true,
    });
    expect(flagged.status).toBe(200);
    expect(await flagged.json()).toEqual({
      clientId: application.clientId,
      firstParty: true,
    });
    const after = await openConsent({ client, scope: "traces:read" });
    expect(after.view.firstParty).toBe(true);

    expect(
      (await admin("/lf_oauth_missing", "PATCH", { firstParty: true })).status,
    ).toBe(404);
    expect(
      (await admin(`/${application.clientId}`, "PATCH", { firstParty: "yes" }))
        .status,
    ).toBe(400);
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
          scope: "openid",
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          code_challenge_method: "S256",
        })}`,
        { redirect: "manual" },
      );
      expect(response.headers.get("location")).toBeNull();
      return { status: response.status, body: await response.text() };
    }

    it("advertises support in discovery", async () => {
      const discovery = await (
        await fetch(`${baseUrl}/api/oauth/.well-known/openid-configuration`)
      ).json();
      expect(discovery.client_id_metadata_document_supported).toBe(true);
    });

    it("lets a client sign in without registering, names its host on the consent page and caps it at the MCP scopes", async () => {
      // The document asks for scopes beyond what MCP clients may have.
      const clientId = publishDocument({
        langfuse_api_scopes: ["traces:read", "traces:write"],
      });
      const { view, tokens, basicAuth, projectId } = await connect({
        client: {
          clientId,
          clientSecret: null,
          // Loopback callbacks may use any port.
          redirectUri: "http://127.0.0.1:53682/callback",
        },
        scope: "openid traces:read traces:write",
      });
      expect(basicAuth).toBeUndefined();
      expect(view).toMatchObject({
        clientName: "Example CIMD client",
        clientHost: "client.example",
        firstParty: false,
        apiScopes: ["traces:read"],
      });
      expect(tokens.scope).toBe("traces:read");
      expect(
        await enforceAuth({
          req: {
            headers: {
              authorization: `Bearer ${tokens.access_token}`,
              "langfuse-project-id": projectId,
            },
            query: {},
            url: "/api/public/traces",
          } as unknown as NextApiRequest,
          action: "traces:read",
        }),
      ).toMatchObject({ success: true });
    });

    it("refuses documents with callbacks self-registered clients may not use", async () => {
      const clientId = publishDocument({
        redirect_uris: ["https://attacker.example/callback"],
        application_type: "web",
      });
      const { status, body } = await authorizeError(
        clientId,
        "https://attacker.example/callback",
      );
      expect(status).toBe(400);
      expect(body).toContain("client is not allowed");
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

    it("does not show a host for registered applications", async () => {
      const { view } = await openConsent();
      expect(view.clientHost).toBeNull();
    });
  });
});
