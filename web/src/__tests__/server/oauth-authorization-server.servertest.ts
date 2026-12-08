/** @vitest-environment node */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";

import { Role, UnauthorizedError } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import type { env } from "@/src/env.mjs";
import {
  generateOAuthApplicationCredentials,
  hashClientSecret,
} from "@/src/features/oauth/server/applications";
import {
  getApiResource,
  getIssuer,
  getMcpResource,
} from "@/src/features/oauth/server/config";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import oidcRoute from "@/src/pages/api/oauth/[...oidc]";
import registerRoute from "@/src/pages/api/oauth/register";
import decisionRoute from "@/src/pages/api/oauth/interaction/[uid]/decision";
import detailsRoute from "@/src/pages/api/oauth/interaction/[uid]/details";
import interactionRoute from "@/src/pages/api/oauth/interaction/[uid]/index";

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
    env: { ...actual.env, LANGFUSE_OAUTH_SERVER_ENABLED: "true" },
  };
});

type Route = (req: NextApiRequest, res: NextApiResponse) => unknown;

const INTERACTION_STEPS: Record<string, Route> = {
  "": interactionRoute,
  "/details": detailsRoute,
  "/decision": decisionRoute,
};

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
    if (url.pathname === "/api/oauth/register") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const nextReq = req as unknown as NextApiRequest;
      nextReq.body = raw ? JSON.parse(raw) : undefined;
      await registerRoute(nextReq, nextRes);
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
  /**
   * connect has a member of a new project authorize a client, by default the
   * example app asking for traces:read and traces:write, and exchanges the code.
   */
  async function connect({
    client,
    scope = "openid email traces:read traces:write",
    resource,
  }: { client?: TestClient; scope?: string; resource?: string } = {}) {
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
    expect(view.kind).toBe("consent");

    // The consent page navigates to the URL the decision returns.
    const { redirectTo } = await (
      await go(
        `/api/oauth/interaction/${uid}/decision`,
        postJson({ approve: true, projectId }),
      )
    ).json();
    response = await go(redirectTo);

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
    return {
      view,
      orgId,
      projectId,
      user,
      clientId,
      basicAuth,
      tokenRequest,
      tokens,
    };
  }

  it("issues project-bound tokens limited to the application's scopes through the authorization code flow", async () => {
    const {
      view,
      orgId,
      projectId,
      user,
      clientId,
      basicAuth,
      tokenRequest,
      tokens,
    } = await connect();
    expect(view).toMatchObject({
      clientName: "Example app",
      oidcScopes: ["openid", "email"],
      apiScopes: ["traces:read"],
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
      langfuse_project_id: projectId,
      langfuse_org_id: orgId,
    });

    const refreshed = await (
      await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      })
    ).json();
    expect(refreshed.access_token).toEqual(expect.any(String));
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    const replay = await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect((await replay.json()).error).toBe("invalid_grant");
  });

  it("accepts its access tokens on the public API within their scopes, project and the user's current role", async () => {
    const { orgId, projectId, user, basicAuth, tokens } = await connect();
    expect(tokens.access_token).toMatch(/^lf_oat_/);
    const authorizeAs = (
      action: "traces:read" | "traces:create" | "prompts:read",
      token = tokens.access_token,
    ) =>
      enforceAuth({
        req: {
          headers: { authorization: `Bearer ${token}` },
          query: {},
          url: "/api/public/traces",
        } as unknown as NextApiRequest,
        action,
      });

    expect(await authorizeAs("traces:read")).toMatchObject({
      success: true,
      scope: { orgId, projectId },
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

  it("lets MCP clients register themselves and get tokens that only work at the MCP endpoint", async () => {
    const discovery = await (
      await fetch(`${baseUrl}/api/oauth/.well-known/openid-configuration`)
    ).json();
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
    expect((await register(["https://attacker.example/callback"])).status).toBe(
      400,
    );
    const registration = await register(["http://127.0.0.1/callback"]);
    expect(registration.status).toBe(201);
    const registered = await registration.json();
    expect(registered.token_endpoint_auth_method).toBe("none");
    expect(registered.client_secret).toBeUndefined();

    // Loopback callbacks may use any port.
    const { tokens } = await connect({
      client: {
        clientId: registered.client_id,
        clientSecret: null,
        redirectUri: "http://127.0.0.1:53682/callback",
      },
      scope: "prompts:read",
      resource: getMcpResource(),
    });
    const authorizeFor = (oauthResource?: string) =>
      enforceAuth({
        req: {
          headers: { authorization: `Bearer ${tokens.access_token}` },
          query: {},
          url: "/api/public/mcp",
        } as unknown as NextApiRequest,
        action: "prompts:read",
        oauthResource,
      });
    expect((await authorizeFor(getMcpResource())).success).toBe(true);
    expect(await authorizeFor()).toMatchObject({
      success: false,
      error: expect.any(UnauthorizedError),
    });
  });
});
