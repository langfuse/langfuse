import * as oauth from "oauth4webapi";

/*
 * The authorization server on the running Langfuse, as CI starts it: Next.js
 * rewrites, the real NextAuth sign-in and the consent page, with the built-in
 * AI gateway client, which CI enables with LANGFUSE_AI_GATEWAY_DEPLOYED.
 * Clients known by a metadata document need an https host to fetch it from;
 * the in-process suites in src/__tests__/server/oauth cover them.
 */

const BASE_URL = "http://localhost:3000";
const ISSUER = new URL(BASE_URL);
const SEED_ORG_ID = "seed-org-id";
const DEMO_USER = { email: "demo@langfuse.com", password: "password" };
const GATEWAY_CLIENT: oauth.Client = { client_id: "langfuse-ai-gateway" };
const REDIRECT_URI = "http://127.0.0.1:8976/callback";
const insecure = { [oauth.allowInsecureRequests]: true };

/** browser keeps cookies and returns redirects instead of following them. */
function browser() {
  const cookies = new Map<string, string>();
  return async (path: string | URL, init: RequestInit = {}) => {
    const response = await fetch(new URL(path, BASE_URL), {
      ...init,
      redirect: "manual",
      headers: {
        ...init.headers,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const index = pair.indexOf("=");
      cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return response;
  };
}

/** signInToLangfuse signs the browser in with NextAuth's credentials provider, as the sign-in form does. */
async function signInToLangfuse(go: ReturnType<typeof browser>) {
  const { csrfToken } = await (await go("/api/auth/csrf")).json();
  const response = await go("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...DEMO_USER, csrfToken, json: "true" }),
  });
  expect(response.status).toBeLessThan(400);
}

async function discover() {
  return oauth.processDiscoveryResponse(
    ISSUER,
    await oauth.discoveryRequest(ISSUER, { algorithm: "oauth2", ...insecure }),
  );
}

describe("OAuth on the running Langfuse", () => {
  it("serves discovery at the well-known URLs clients use, through Next.js rewrites", async () => {
    const server = await discover();
    expect(server).toMatchObject({
      issuer: BASE_URL,
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
    });
    const openIdPath = await fetch(
      `${BASE_URL}/.well-known/openid-configuration`,
    );
    expect((await openIdPath.json()).issuer).toBe(BASE_URL);

    for (const resource of [
      `${BASE_URL}/api/public/mcp`,
      `${BASE_URL}/ai-gateway`,
    ]) {
      const url = new URL(resource);
      expect(
        await oauth.processResourceDiscoveryResponse(
          url,
          await oauth.resourceDiscoveryRequest(url, insecure),
        ),
      ).toMatchObject({ resource, authorization_servers: [BASE_URL] });
    }

    const mcp = await fetch(`${BASE_URL}/api/public/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(mcp.status).toBe(401);
    expect(mcp.headers.get("www-authenticate")).toContain(
      `resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/api/public/mcp"`,
    );
  });

  it("signs a signed-out user in through NextAuth, shows the consent page and issues gateway tokens MCP refuses", async () => {
    const server = await discover();
    const verifier = oauth.generateRandomCodeVerifier();
    const state = oauth.generateRandomState();
    const authorize = new URL(server.authorization_endpoint!);
    authorize.search = new URLSearchParams({
      client_id: GATEWAY_CLIENT.client_id,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: "gateway:invoke",
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
    }).toString();

    // Signed out, the request goes to the sign-in page and remembers where
    // to come back to.
    const go = browser();
    const interaction = (await go(authorize)).headers.get("location")!;
    expect(interaction).toMatch(/^\/api\/oauth\/interaction\/[^/]+$/);
    const signInPage = (await go(interaction)).headers.get("location")!;
    expect(signInPage).toBe(
      `/auth/sign-in?targetPath=${encodeURIComponent(interaction)}`,
    );

    await signInToLangfuse(go);
    const resumed = (await go(interaction)).headers.get("location")!;
    const consentStep = (await go(resumed)).headers.get("location")!;
    const uid = consentStep.split("/").pop()!;
    const consentPage = (await go(consentStep)).headers.get("location")!;
    expect(consentPage).toBe(`/oauth/consent/${uid}`);
    const page = await go(consentPage);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );

    const view = await (
      await go(`/api/oauth/interaction/${uid}/details`)
    ).json();
    expect(view).toMatchObject({
      clientName: "Langfuse AI gateway",
      trust: "langfuse",
      local: true,
      scopes: ["gateway:invoke"],
    });

    const decision = await go(`/api/oauth/interaction/${uid}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({
        approve: true,
        organizationId: SEED_ORG_ID,
        scopes: ["gateway:invoke"],
      }),
    });
    expect(decision.status).toBe(200);
    const { redirectTo } = await decision.json();
    const callback = new URL((await go(redirectTo)).headers.get("location")!);

    const params = oauth.validateAuthResponse(
      server,
      GATEWAY_CLIENT,
      callback,
      state,
    );
    const tokens = await oauth.processAuthorizationCodeResponse(
      server,
      GATEWAY_CLIENT,
      await oauth.authorizationCodeGrantRequest(
        server,
        GATEWAY_CLIENT,
        oauth.None(),
        params,
        REDIRECT_URI,
        verifier,
        insecure,
      ),
    );
    expect(tokens).toMatchObject({ scope: "gateway:invoke", expires_in: 900 });

    const atMcp = await fetch(`${BASE_URL}/api/public/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(atMcp.status).toBe(401);
    expect(atMcp.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );

    // Revoking ends the grant, so the refresh token stops working too.
    await oauth.processRevocationResponse(
      await oauth.revocationRequest(
        server,
        GATEWAY_CLIENT,
        oauth.None(),
        tokens.refresh_token!,
        insecure,
      ),
    );
    await expect(
      oauth.processRefreshTokenResponse(
        server,
        GATEWAY_CLIENT,
        await oauth.refreshTokenGrantRequest(
          server,
          GATEWAY_CLIENT,
          oauth.None(),
          tokens.refresh_token!,
          insecure,
        ),
      ),
    ).rejects.toMatchObject({ error: "invalid_grant" });
  });
});
