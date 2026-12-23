import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from "node:http";
import { type AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";

import { Role } from "@langfuse/shared";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { setSession } from "@/src/__tests__/server/oauth/mocks";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { authenticator } from "@/src/features/apiKey/authenticator";
import {
  groupScopes,
  presetLevel,
  scopesForLevels,
} from "@/src/features/oauth/scopes";
import {
  getIssuer,
  getMcpResource,
  hashOAuthCredential,
} from "@/src/features/oauth/server/config";
import { type ConsentRequest } from "@/src/features/oauth/server/interaction";
import oidcRoute from "@/src/pages/api/oauth/[...oidc]";
import decisionRoute from "@/src/pages/api/oauth/interaction/[uid]/decision";
import detailsRoute from "@/src/pages/api/oauth/interaction/[uid]/details";
import interactionRoute from "@/src/pages/api/oauth/interaction/[uid]/index";
import mcpRoute from "@/src/pages/api/public/mcp/index";
import protectedResourceRoute from "@/src/pages/api/well-known/oauth-protected-resource";

/*
 * The OAuth test harness. It serves the authorization server, the consent
 * API and MCP from their real Next.js route handlers on a local port, against
 * the test Postgres, with only the NextAuth session replaced (see mocks.ts).
 * Clients address the issuer's real URLs; `toServer` sends them here.
 *
 * Test files call `useOAuthServer()` once and mock the session and env:
 *
 *   vi.mock("@/src/env.mjs", async (importOriginal) =>
 *     (await import("./mocks")).withOAuthServerEnv(await importOriginal()));
 *   vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);
 */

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

/** rewriteWellKnown applies next.config.mjs's discovery rewrites, which the e2e suite checks on the real server. */
function rewriteWellKnown(url: URL): URL {
  if (
    url.pathname === "/.well-known/oauth-authorization-server" ||
    url.pathname === "/.well-known/openid-configuration"
  ) {
    url.pathname = "/api/oauth/.well-known/openid-configuration";
  }
  const resource = url.pathname.match(
    /^\/\.well-known\/oauth-protected-resource(\/.*)?$/,
  );
  if (resource) {
    url.pathname = "/api/well-known/oauth-protected-resource";
    for (const segment of (resource[1] ?? "").split("/").filter(Boolean)) {
      url.searchParams.append("path", segment);
    }
  }
  return url;
}

/** parseBody parses a request body as Next.js's default body parser does. */
function parseBody(raw: string, contentType = ""): unknown {
  if (!raw) return undefined;
  if (contentType.startsWith("application/json")) return JSON.parse(raw);
  if (contentType.startsWith("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  return raw;
}

/** jsonRouteFor finds the route serving a path other than the provider's, with the query its path segments set. */
function jsonRouteFor(pathname: string) {
  const interaction = pathname.match(
    /^\/api\/oauth\/interaction\/([^/]+)(|\/details|\/decision)$/,
  );
  if (interaction) {
    return {
      route: INTERACTION_STEPS[interaction[2]],
      query: { uid: interaction[1] },
    };
  }
  return Object.hasOwn(JSON_ROUTES, pathname)
    ? { route: JSON_ROUTES[pathname], query: {} }
    : null;
}

async function serve(req: IncomingMessage, res: ServerResponse) {
  const url = rewriteWellKnown(new URL(req.url ?? "/", "http://localhost"));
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

  const jsonRoute = jsonRouteFor(url.pathname);
  const nextReq = req as unknown as NextApiRequest;
  // Like Next.js: JSON routes get a parsed body, the provider reads its own.
  if (jsonRoute) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    nextReq.query = {
      ...Object.fromEntries(
        [...new Set(url.searchParams.keys())].map((key) => {
          const values = url.searchParams.getAll(key);
          return [key, values.length > 1 ? values : values[0]];
        }),
      ),
      ...jsonRoute.query,
    };
    nextReq.body = parseBody(raw, req.headers["content-type"]);
    await jsonRoute.route(nextReq, nextRes);
    return;
  }
  if (!url.pathname.startsWith("/api/oauth/")) {
    res.writeHead(404).end();
    return;
  }
  nextReq.query = {
    ...Object.fromEntries(url.searchParams),
    oidc: url.pathname.replace(/^\/api\/oauth\//, "").split("/"),
  };
  await oidcRoute(nextReq, nextRes);
}

let baseUrl = "";

/** documents are the client metadata documents the test publishes, by URL. */
const documents = new Map<string, Record<string, unknown>>();
/** documentResponses override how a document URL answers, for misbehaving hosts. */
const documentResponses = new Map<
  string,
  (init?: RequestInit) => Promise<Response>
>();

/**
 * useOAuthServer starts the routes on a local port for the test file and
 * becomes the host of every published metadata document: the provider
 * fetches documents with the global fetch, which answers for published URLs
 * and passes everything else through.
 */
export function useOAuthServer(): void {
  let server: HttpServer;
  let fetchSpy: { mockRestore(): void } | undefined;
  beforeAll(async () => {
    const realFetch = globalThis.fetch;
    fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        const respond = documentResponses.get(url);
        if (respond) return respond(init);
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
    server = createServer((req, res) => {
      serve(req, res).catch((error: unknown) => {
        res.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    fetchSpy?.mockRestore();
    await new Promise((resolve) => server.close(resolve));
  });
}

/** toServer sends a URL on the issuer, or a path, to the routes under test. */
export function toServer(url: string | URL): URL {
  const href = String(url);
  const local = href.startsWith(getIssuer())
    ? href.slice(getIssuer().length)
    : href;
  return new URL(local, baseUrl);
}

/** issuerFetch is a fetch for client libraries: they use the issuer's real URLs, and it delivers them here. */
export const issuerFetch: typeof fetch = (input, init) => {
  const request = input instanceof Request ? input : undefined;
  const url = request ? request.url : String(input);
  if (!url.startsWith(getIssuer())) return fetch(input, init);
  return request
    ? fetch(new Request(toServer(url), request), init)
    : fetch(toServer(url), init);
};

/** publishDocument serves a client metadata document at a new URL on client.example, which is the client's ID. */
export function publishDocument(
  metadata: Record<string, unknown> = {},
): string {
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

/** serveDocument publishes a document at the URL in its own client_id, as its publisher does. */
export function serveDocument<T extends { client_id: string }>(
  document: T,
): string {
  documents.set(document.client_id, { ...document });
  return document.client_id;
}

/** answerDocumentWith makes a document URL answer with whatever the test returns. */
export function answerDocumentWith(
  url: string,
  respond: (init?: RequestInit) => Promise<Response>,
): void {
  documentResponses.set(url, respond);
}

/** browser follows the authorization flow like a browser: it keeps cookies and returns redirects instead of following them. */
export function browser() {
  const cookies = new Map<string, string>();
  return async (path: string | URL, init: RequestInit = {}) => {
    const response = await fetch(toServer(path), {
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

type Browser = ReturnType<typeof browser>;

/** postJson is a same-origin JSON POST, as the consent page sends it. */
export const postJson = (body: Record<string, unknown>): RequestInit => ({
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: new URL(getIssuer()).origin,
  },
  body: JSON.stringify(body),
});

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

type TestClient = { clientId: string; redirectUri: string };

/** documentClient is an MCP client known by a new metadata document with a loopback callback. */
export function documentClient(
  metadata: Record<string, unknown> = {},
): TestClient {
  return {
    clientId: publishDocument(metadata),
    redirectUri: "http://127.0.0.1/callback",
  };
}

/** gatewayClient is the built-in AI gateway helper, on its default port. */
export const gatewayClient: TestClient = {
  clientId: "langfuse-ai-gateway",
  redirectUri: "http://127.0.0.1:8976/callback",
};

/** signInAs makes the user the signed-in Langfuse user; null signs out. */
export function signInAs(userId: string | null): void {
  setSession(userId ? createSession({ user: { id: userId } }) : null);
}

/** newMember creates a project in a new organization and a member of it, who is the signed-in user. */
export async function newMember(role: Role = Role.MEMBER) {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  const user = await prisma.user.create({
    data: { email: `oauth-${randomUUID()}@example.com`, name: "OAuth User" },
  });
  await createOrgMembership(prisma, { orgId, userId: user.id, role });
  signInAs(user.id);
  return { orgId, projectId, user };
}

/** tokenClient sends token and revocation requests as the public client. */
export function tokenClient({ clientId }: TestClient) {
  const post = (path: string, params: Record<string, string>) =>
    fetch(toServer(`/api/oauth/${path}`), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, client_id: clientId }),
    });
  return {
    token: (params: Record<string, string>) => post("token", params),
    revoke: (token: string) => post("revoke", { token }),
    refresh: (refreshToken: string) =>
      post("token", {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
  };
}

/** authorizationUrl is the authorize request a public PKCE client sends; the verifier comes back with it. */
export function authorizationUrl(
  client: TestClient,
  params: { scope: string; resource?: string; state?: string },
) {
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(`${getIssuer()}/api/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: "code",
    scope: params.scope,
    ...(params.resource ? { resource: params.resource } : {}),
    state: params.state ?? "state-1",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return { url, verifier };
}

/** authorizeStatus starts an authorization for MCP and returns the status, where it sends the browser and the body. */
export async function authorizeStatus(clientId: string, redirectUri: string) {
  const { url } = authorizationUrl(
    { clientId, redirectUri },
    { scope: "prompts:read", resource: getMcpResource() },
  );
  const response = await fetch(toServer(url), { redirect: "manual" });
  return {
    status: response.status,
    location: response.headers.get("location"),
    body: await response.text(),
  };
}

/** followToConsent takes a browser from an authorize URL, through sign-in, to the consent the page shows. */
export async function followToConsent(
  go: Browser,
  url: string | URL,
  headers?: Record<string, string>,
) {
  let response = await go(url, { headers });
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
  const details = await go(`/api/oauth/interaction/${uid}/details`);
  const view = (await details.json()) as ConsentRequest;
  return { uid, view };
}

/** openConsent has the signed-in user start authorizing a client, up to the consent page. */
export async function openConsent(
  client: TestClient,
  {
    scope,
    resource,
    headers,
  }: { scope: string; resource?: string; headers?: Record<string, string> },
) {
  const { url, verifier } = authorizationUrl(client, { scope, resource });
  const go = browser();
  const { uid, view } = await followToConsent(go, url, headers);
  return { go, uid, view, verifier };
}

type Consent = Awaited<ReturnType<typeof openConsent>>;

/** scopesForPreset is what the consent page grants when the user sets every resource to one level. */
const scopesForPreset = (scopes: string[], preset: "read" | "write") => {
  const groups = groupScopes(scopes);
  return scopesForLevels(
    groups,
    Object.fromEntries(groups.map((g) => [g.key, presetLevel(g, preset)])),
  );
};

/** decide answers a consent as the consent page does and returns the response. */
export const decide = (
  { go, uid }: Pick<Consent, "go" | "uid">,
  body: Record<string, unknown>,
  init: RequestInit = postJson(body),
) => go(`/api/oauth/interaction/${uid}/decision`, init);

/** approveConsent approves at the preset level and returns the URL the browser is sent back to the client with. */
export async function approveConsent(
  consent: Pick<Consent, "go" | "uid" | "view">,
  decision: { organizationId: string; access: "read" | "write" },
): Promise<URL> {
  const answer = await decide(consent, {
    approve: true,
    organizationId: decision.organizationId,
    scopes: scopesForPreset(consent.view.scopes, decision.access),
  });
  expect(answer.status).toBe(200);
  const { redirectTo } = await answer.json();
  return new URL((await consent.go(redirectTo)).headers.get("location")!);
}

/** userApproves plays the signed-in user from an authorize URL to the callback the client receives. */
export async function userApproves(
  url: string | URL,
  decision: { organizationId: string; access: "read" | "write" },
): Promise<URL> {
  const go = browser();
  const consent = await followToConsent(go, url);
  return approveConsent({ go, ...consent }, decision);
}

/** approve answers the consent and exchanges the code, as the client. */
export async function approve(
  client: TestClient,
  consent: Consent,
  decision: { organizationId: string; access: "read" | "write" },
) {
  const callback = await approveConsent(consent, decision);
  expect(`${callback.origin}${callback.pathname}`).toBe(client.redirectUri);
  expect(callback.searchParams.get("state")).toBe("state-1");
  expect(callback.searchParams.get("iss")).toBe(getIssuer());
  const exchange = () =>
    tokenClient(client).token({
      grant_type: "authorization_code",
      code: callback.searchParams.get("code")!,
      redirect_uri: client.redirectUri,
      code_verifier: consent.verifier,
    });
  const tokens = await (await exchange()).json();
  expect(tokens.token_type).toBe("Bearer");
  return { tokens, exchange, callback };
}

/** signIn runs a whole sign-in for the signed-in user and returns the client's tokens. */
export async function signIn(
  client: TestClient,
  request: { scope: string; resource?: string },
  decision: { organizationId: string; access: "read" | "write" },
) {
  return (await approve(client, await openConsent(client, request), decision))
    .tokens as { access_token: string; refresh_token: string; scope: string };
}

/** authenticateFor authenticates a token as the API serving `resource` would; without one, as the public API does. */
export const authenticateFor = (token: string, resource?: string) =>
  authenticator.authenticate({
    headers: bearer(token),
    oauthResource: resource,
  });

export const tokenRow = (token: string) =>
  prisma.oAuthToken.findUniqueOrThrow({
    where: { id: hashOAuthCredential(token) },
  });

export const resolveAtGateway = (token: string) =>
  new GatewayApiKeyAuthenticator(prisma).authenticateKey({
    fastHashedSecretKey: hashOAuthCredential(token),
    apiFormat: "anthropic.messages",
  });

/** callMcp sends one JSON-RPC request to MCP. */
const callMcp = (
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string> = {},
) =>
  fetch(toServer("/api/public/mcp"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

export const initializeMcp = (headers: Record<string, string> = {}) =>
  callMcp(
    "initialize",
    {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "oauth-test", version: "1.0.0" },
    },
    headers,
  );
