/** @vitest-environment node */
import * as oauth from "oauth4webapi";
import * as openid from "openid-client";

import { REAL_CLIENT_DOCUMENTS } from "@/src/__tests__/server/oauth/clientDocuments";
import {
  approveConsent,
  authenticateFor,
  authorizationUrl,
  browser,
  documentClient,
  followToConsent,
  gatewayClient,
  issuerFetch,
  newMember,
  resolveAtGateway,
  serveDocument,
  toServer,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
} from "@/src/features/oauth/server/config";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

/*
 * Protocol conformance, judged by two independent, spec-strict client
 * libraries from oidc-provider's author: openid-client and oauth4webapi. They
 * validate what a hand-written test might not, such as issuer equality, the
 * iss response parameter (RFC 9207), state and PKCE.
 */

const libraryFetch = (url: string, options: object) =>
  issuerFetch(url, options as RequestInit);
const libraryOptions = {
  [oauth.customFetch]: libraryFetch,
  [oauth.allowInsecureRequests]: true,
};

/** userApproves plays the signed-in user from an authorize URL to the callback the client receives. */
async function userApproves(url: URL, organizationId: string): Promise<URL> {
  const go = browser();
  const consent = await followToConsent(go, url);
  return approveConsent({ go, ...consent }, { organizationId, access: "read" });
}

describe("protocol conformance with openid-client and oauth4webapi", () => {
  it("describes itself as RFC 8414 and RFC 9728 require: one issuer, PKCE S256, public clients, no registration and no OpenID Connect", async () => {
    const issuer = new URL(getIssuer());
    const server = await oauth.processDiscoveryResponse(
      issuer,
      await oauth.discoveryRequest(issuer, {
        algorithm: "oauth2",
        ...libraryOptions,
      }),
    );
    expect(server).toMatchObject({
      issuer: getIssuer(),
      authorization_endpoint: `${getIssuer()}/api/oauth/authorize`,
      token_endpoint: `${getIssuer()}/api/oauth/token`,
      revocation_endpoint: `${getIssuer()}/api/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
    for (const field of [
      "registration_endpoint",
      "userinfo_endpoint",
      "introspection_endpoint",
      "jwks_uri",
      "id_token_signing_alg_values_supported",
      "pushed_authorization_request_endpoint",
    ]) {
      expect(server).not.toHaveProperty(field);
    }

    // The same document answers at the OpenID Connect path some clients try.
    const config = await openid.discovery(
      issuer,
      "any-client",
      undefined,
      openid.None(),
      {
        algorithm: "oidc",
        ...libraryOptions,
        execute: [openid.allowInsecureRequests],
      },
    );
    expect(config.serverMetadata().issuer).toBe(getIssuer());

    for (const [resource, scopes] of [
      [getMcpResource(), expect.arrayContaining(["prompts:read"])],
      [getGatewayResource(), [GATEWAY_SCOPE]],
    ] as const) {
      const url = new URL(resource);
      const metadata = await oauth.processResourceDiscoveryResponse(
        url,
        await oauth.resourceDiscoveryRequest(url, libraryOptions),
      );
      expect(metadata).toMatchObject({
        resource,
        authorization_servers: [getIssuer()],
        scopes_supported: scopes,
      });
    }
  });

  it("openid-client signs in Claude Code by its metadata document, checking state, PKCE and iss, then refreshes with rotation and revokes", async () => {
    const { orgId } = await newMember();
    const clientId = serveDocument(REAL_CLIENT_DOCUMENTS.claudeCode);
    const redirectUri = "http://localhost:47213/callback";
    const config = await openid.discovery(
      new URL(getIssuer()),
      clientId,
      undefined,
      openid.None(),
      {
        algorithm: "oauth2",
        ...libraryOptions,
        execute: [openid.allowInsecureRequests],
      },
    );

    const verifier = openid.randomPKCECodeVerifier();
    const state = openid.randomState();
    const url = openid.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: "traces:read prompts:read",
      resource: getMcpResource(),
      code_challenge: await openid.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
    });
    const callback = await userApproves(url, orgId);

    const tokens = await openid.authorizationCodeGrant(config, callback, {
      pkceCodeVerifier: verifier,
      expectedState: state,
    });
    expect(tokens).toMatchObject({
      token_type: "bearer",
      scope: "traces:read prompts:read",
      expires_in: 900,
    });
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: true });

    const refreshed = await openid.refreshTokenGrant(
      config,
      tokens.refresh_token!,
    );
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    expect(refreshed.scope).toBe(tokens.scope);

    // RFC 7009: revoking the refresh token ends the grant and every access token of it.
    await openid.tokenRevocation(config, refreshed.refresh_token!);
    for (const token of [tokens.access_token, refreshed.access_token]) {
      expect(await authenticateFor(token, getMcpResource())).toMatchObject({
        success: false,
      });
    }
    await expect(
      openid.refreshTokenGrant(config, refreshed.refresh_token!),
    ).rejects.toMatchObject({ error: "invalid_grant" });
  });

  it("oauth4webapi signs in the built-in gateway client, gets a token only the AI gateway accepts, and revoking it ends the grant", async () => {
    const { orgId, user } = await newMember();
    const issuer = new URL(getIssuer());
    const server = await oauth.processDiscoveryResponse(
      issuer,
      await oauth.discoveryRequest(issuer, {
        algorithm: "oauth2",
        ...libraryOptions,
      }),
    );
    const client: oauth.Client = { client_id: gatewayClient.clientId };
    const verifier = oauth.generateRandomCodeVerifier();
    const state = oauth.generateRandomState();
    const url = new URL(server.authorization_endpoint!);
    url.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: gatewayClient.redirectUri,
      response_type: "code",
      scope: GATEWAY_SCOPE,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
    }).toString();
    const callback = await userApproves(url, orgId);

    const params = oauth.validateAuthResponse(server, client, callback, state);
    const tokens = await oauth.processAuthorizationCodeResponse(
      server,
      client,
      await oauth.authorizationCodeGrantRequest(
        server,
        client,
        oauth.None(),
        params,
        gatewayClient.redirectUri,
        verifier,
        libraryOptions,
      ),
    );
    expect(tokens.scope).toBe(GATEWAY_SCOPE);
    expect(await resolveAtGateway(tokens.access_token)).toMatchObject({
      organizationId: orgId,
      userId: user.id,
    });
    expect(
      await authenticateFor(tokens.access_token, getMcpResource()),
    ).toMatchObject({ success: false });

    // RFC 7009 §2.1 lets revoking any token end the grant; this server does.
    await oauth.processRevocationResponse(
      await oauth.revocationRequest(
        server,
        client,
        oauth.None(),
        tokens.access_token,
        libraryOptions,
      ),
    );
    await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      oauth.processRefreshTokenResponse(
        server,
        client,
        await oauth.refreshTokenGrantRequest(
          server,
          client,
          oauth.None(),
          tokens.refresh_token!,
          libraryOptions,
        ),
      ),
    ).rejects.toMatchObject({ error: "invalid_grant" });
  });

  it("sends authorization errors back to a known callback, with state and iss, and never redirects to a client or callback it does not know", async () => {
    await newMember();
    const client = documentClient();
    /** authorizeWith sends an authorization request with some parameters changed; null removes one. */
    const authorizeWith = async (changes: Record<string, string | null>) => {
      const { url } = authorizationUrl(client, {
        scope: "traces:read",
        resource: getMcpResource(),
      });
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) url.searchParams.delete(key);
        else url.searchParams.set(key, value);
      }
      const response = await fetch(toServer(url), { redirect: "manual" });
      const location = response.headers.get("location");
      if (!location) return { status: response.status, back: null };
      // Responses that would carry tokens put errors in the fragment.
      const back = new URL(location);
      if (back.hash) back.search = back.hash.slice(1);
      back.hash = "";
      return { status: response.status, back };
    };

    // RFC 6749 §4.1.2.1: with a valid client and callback, errors go back to it.
    for (const [changes, error] of [
      [
        { code_challenge: null, code_challenge_method: null },
        "invalid_request",
      ],
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ resource: "https://elsewhere.example/api" }, "invalid_target"],
    ] as const) {
      const { back } = await authorizeWith(changes);
      expect(back?.origin + (back?.pathname ?? "")).toBe(client.redirectUri);
      expect(back?.searchParams.get("error")).toBe(error);
      expect(back?.searchParams.get("state")).toBe("state-1");
      expect(back?.searchParams.get("iss")).toBe(getIssuer());
    }

    // An unknown client or unregistered callback is never redirected to.
    const untrusted: Record<string, string>[] = [
      { client_id: "https://client.example/unknown/client.json" },
      { redirect_uri: "http://127.0.0.1/elsewhere" },
      { redirect_uri: "https://attacker.example/callback" },
    ];
    for (const changes of untrusted) {
      const { status, back } = await authorizeWith(changes);
      expect(status).toBe(400);
      expect(back).toBeNull();
    }
  });

  it("answers token requests that must fail with RFC 6749 §5.2 errors and never caches token responses", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const { url, verifier } = authorizationUrl(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    const code = (await userApproves(url, orgId)).searchParams.get("code")!;
    const { token } = tokenClient(client);
    const exchange = (changes: Record<string, string>) =>
      token({
        grant_type: "authorization_code",
        code,
        redirect_uri: client.redirectUri,
        code_verifier: verifier,
        ...changes,
      });

    for (const [response, status, error] of [
      [await exchange({ code_verifier: "x".repeat(43) }), 400, "invalid_grant"],
      [
        await exchange({ redirect_uri: "http://127.0.0.1:1/other" }),
        400,
        "invalid_grant",
      ],
      [
        await exchange({ grant_type: "client_credentials" }),
        400,
        "unsupported_grant_type",
      ],
      [
        await tokenClient(documentClient()).token({
          grant_type: "authorization_code",
          code,
          redirect_uri: client.redirectUri,
          code_verifier: verifier,
        }),
        400,
        "invalid_grant",
      ],
    ] as const) {
      expect(response.status).toBe(status);
      expect((await response.json()).error).toBe(error);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    // A public client cannot authenticate with a secret it does not have.
    const withSecret = await fetch(toServer("/api/oauth/token"), {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:secret`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: client.redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(withSecret.status).toBe(401);
    expect((await withSecret.json()).error).toBe("invalid_client");
  });
});
