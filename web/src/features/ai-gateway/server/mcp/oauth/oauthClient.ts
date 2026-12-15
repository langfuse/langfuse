import {
  type AuthorizationServerMetadata,
  checkResourceAllowed,
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  IssuerMismatchError,
  OAuthError,
  type OAuthTokens,
  refreshAuthorization,
  resourceUrlFromServerUrl,
  selectClientAuthMethod,
  startAuthorization as mcpStartAuthorization,
  validateAuthorizationResponseIssuer,
  validateClientMetadataUrl,
} from "@modelcontextprotocol/client";
import { InvalidRequestError } from "@langfuse/shared";
import {
  createSecureLlmFetch,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import { GATEWAY_MCP_PROTOCOL_VERSION } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import type {
  GatewayMcpOAuthTokenAuthMethod,
  GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const DISCOVERY_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 10_000;
const REVOCATION_TIMEOUT_MS = 5_000;
const REVOCATION_CONCURRENCY = 10;
const OAUTH_CLIENT_NAME = "Langfuse AI Gateway";
const LOCALHOST_HOST_PATTERN = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

const PERMANENT_REFRESH_ERRORS = new Set([
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
]);

export const GatewayMcpOAuthTokenPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_token"),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
  tokenType: z.string().min(1),
  expiresAt: z.number().int().positive().nullable(),
  scope: z.string().nullable(),
  issuer: z.string().min(1),
  resource: z.string().min(1).optional(),
});

export type GatewayMcpOAuthTokenPayload = z.infer<
  typeof GatewayMcpOAuthTokenPayloadSchema
>;

export type DiscoveredOAuthMetadata = {
  issuer: string;
  resource: string;
  asMetadata: AuthorizationServerMetadata;
  revocationEndpoint: string | null;
  challengeScope: string | null;
  prmScopesSupported: string[];
};

const DcrResponseSchema = z.object({
  client_id: z.string().min(1),
  client_secret: z.string().min(1).optional(),
});

export async function discoverOAuthServer(
  serverUrl: string,
): Promise<DiscoveredOAuthMetadata> {
  const fetchFn = createOAuthFetch(DISCOVERY_TIMEOUT_MS);
  const serverOrigin = new URL(serverUrl).origin;

  const challenge = await probeMcpServerChallenge(serverUrl, fetchFn);
  if (
    challenge.resourceMetadataUrl &&
    challenge.resourceMetadataUrl.origin !== serverOrigin
  ) {
    throw new InvalidRequestError(
      "MCP server returned a resource_metadata URL whose origin does not match the MCP server.",
    );
  }

  let prm;
  try {
    prm = await discoverOAuthProtectedResourceMetadata(
      serverUrl,
      {
        protocolVersion: GATEWAY_MCP_PROTOCOL_VERSION,
        resourceMetadataUrl: challenge.resourceMetadataUrl,
      },
      fetchFn,
    );
  } catch {
    throw new InvalidRequestError(
      "Could not discover OAuth Protected Resource Metadata (RFC 9728) for this MCP server.",
    );
  }

  if (new URL(prm.resource).origin !== serverOrigin) {
    throw new InvalidRequestError(
      "MCP Protected Resource Metadata resource origin does not match the MCP server.",
    );
  }
  if (
    !checkResourceAllowed({
      requestedResource: resourceUrlFromServerUrl(serverUrl),
      configuredResource: prm.resource,
    })
  ) {
    throw new InvalidRequestError(
      "MCP Protected Resource Metadata resource does not match the MCP server URL.",
    );
  }

  const issuer = prm.authorization_servers?.[0]?.trim();
  if (!issuer) {
    throw new InvalidRequestError(
      "MCP server Protected Resource Metadata did not advertise an authorization server.",
    );
  }
  await validateOAuthEndpointUrl(issuer, "authorization server issuer");

  let asMetadata: AuthorizationServerMetadata | undefined;
  try {
    asMetadata = await discoverAuthorizationServerMetadata(issuer, {
      fetchFn,
      protocolVersion: GATEWAY_MCP_PROTOCOL_VERSION,
    });
  } catch (error) {
    if (error instanceof IssuerMismatchError) {
      throw new InvalidRequestError(
        `Authorization server metadata issuer does not match expected issuer "${issuer}".`,
      );
    }
    throw new InvalidRequestError(
      "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
    );
  }
  if (!asMetadata) {
    throw new InvalidRequestError(
      "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
    );
  }
  if (!asMetadata.code_challenge_methods_supported?.includes("S256")) {
    throw new InvalidRequestError(
      "Upstream authorization server does not advertise PKCE S256 support.",
    );
  }

  const revocationEndpoint =
    "revocation_endpoint" in asMetadata &&
    typeof asMetadata.revocation_endpoint === "string"
      ? asMetadata.revocation_endpoint
      : null;
  for (const [label, url] of [
    ["authorization_endpoint", asMetadata.authorization_endpoint],
    ["token_endpoint", asMetadata.token_endpoint],
    ["registration_endpoint", asMetadata.registration_endpoint],
    ["revocation_endpoint", revocationEndpoint],
  ] as const) {
    if (url) await validateOAuthEndpointUrl(url, label);
  }

  return {
    issuer: asMetadata.issuer,
    resource: prm.resource,
    asMetadata,
    revocationEndpoint,
    challengeScope: challenge.scope ?? null,
    prmScopesSupported: prm.scopes_supported ?? [],
  };
}

export async function registerDynamicOAuthClient(params: {
  registrationEndpoint: string;
  callbackUrl: string;
  supportedAuthMethods: string[];
}): Promise<{ clientId: string; clientSecret: string | null }> {
  const isLoopback = LOCALHOST_HOST_PATTERN.test(
    new URL(params.callbackUrl).hostname,
  );
  const res = await createOAuthFetch(DISCOVERY_TIMEOUT_MS)(
    params.registrationEndpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        client_name: OAUTH_CLIENT_NAME,
        redirect_uris: [params.callbackUrl],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        application_type: isLoopback ? "native" : "web",
        ...(params.supportedAuthMethods.includes("none")
          ? { token_endpoint_auth_method: "none" }
          : {}),
      }),
    },
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new InvalidRequestError(
      `OAuth Dynamic Client Registration failed (HTTP ${res.status}).`,
    );
  }
  const parsed = DcrResponseSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new InvalidRequestError(
      "OAuth Dynamic Client Registration response is missing client_id.",
    );
  }
  return {
    clientId: parsed.data.client_id,
    clientSecret: parsed.data.client_secret ?? null,
  };
}

export function selectTokenAuthMethod(
  clientId: string,
  clientSecret: string | null,
  supportedMethods: string[],
): GatewayMcpOAuthTokenAuthMethod {
  return selectClientAuthMethod(
    buildClientInfo(clientId, clientSecret),
    supportedMethods,
  );
}

export async function createOAuthAuthorizationRequest(params: {
  discovery: DiscoveredOAuthMetadata;
  clientId: string;
  redirectUri: string;
  scope: string | null;
  state: string;
}): Promise<{ authorizationUrl: string; codeVerifier: string }> {
  const { authorizationUrl, codeVerifier } = await mcpStartAuthorization(
    params.discovery.issuer,
    {
      metadata: params.discovery.asMetadata,
      clientInformation: { client_id: params.clientId },
      redirectUrl: params.redirectUri,
      scope: params.scope ?? undefined,
      state: params.state,
      resource: new URL(params.discovery.resource),
    },
  );
  return { authorizationUrl: authorizationUrl.toString(), codeVerifier };
}

export function isCallbackIssuerValid(params: {
  iss: string | null;
  expectedIssuer: string;
  issSupported: boolean;
}): boolean {
  try {
    validateAuthorizationResponseIssuer({
      iss: params.iss ?? undefined,
      expectedIssuer: params.expectedIssuer,
      issParameterSupported: params.issSupported,
    });
    return true;
  } catch {
    return false;
  }
}

export async function exchangeOAuthCode(params: {
  issuer: string;
  tokenEndpoint: string;
  authMethod: GatewayMcpOAuthTokenAuthMethod;
  issSupported: boolean;
  clientId: string;
  clientSecret: string | null;
  code: string;
  iss: string | null;
  codeVerifier: string;
  redirectUri: string;
  resource: string;
}): Promise<GatewayMcpOAuthTokenPayload> {
  const tokens = await exchangeAuthorization(params.issuer, {
    metadata: buildTokenMetadata(params),
    clientInformation: buildClientInfo(params.clientId, params.clientSecret),
    authorizationCode: params.code,
    iss: params.iss ?? undefined,
    codeVerifier: params.codeVerifier,
    redirectUri: params.redirectUri,
    resource: new URL(params.resource),
    fetchFn: createOAuthFetch(TOKEN_TIMEOUT_MS),
  });
  return toStoredTokenPayload(tokens, params.issuer, params.resource);
}

export async function refreshOAuthToken(params: {
  issuer: string;
  tokenEndpoint: string;
  authMethod: GatewayMcpOAuthTokenAuthMethod;
  issSupported: boolean;
  clientId: string;
  clientSecret: string | null;
  refreshToken: string;
  resource: string;
  timeoutMs: number;
}): Promise<
  | { ok: true; token: GatewayMcpOAuthTokenPayload }
  | { ok: false; permanent: boolean; errorCode?: string }
> {
  try {
    const tokens = await refreshAuthorization(params.issuer, {
      metadata: buildTokenMetadata(params),
      clientInformation: buildClientInfo(params.clientId, params.clientSecret),
      refreshToken: params.refreshToken,
      resource: new URL(params.resource),
      fetchFn: createOAuthFetch(params.timeoutMs),
    });
    return {
      ok: true,
      token: toStoredTokenPayload(
        tokens,
        params.issuer,
        params.resource,
        params.refreshToken,
      ),
    };
  } catch (error) {
    if (
      error instanceof OAuthError &&
      PERMANENT_REFRESH_ERRORS.has(error.code)
    ) {
      return { ok: false, permanent: true, errorCode: error.code };
    }
    return { ok: false, permanent: false };
  }
}

export async function revokeTokensBestEffort(
  oauthConfig: GatewayMcpStoredOAuthConfig,
  clientSecret: string | null,
  tokens: readonly GatewayMcpOAuthTokenPayload[],
): Promise<void> {
  const { revocationEndpoint, clientId } = oauthConfig;
  if (!revocationEndpoint || !clientId || tokens.length === 0) return;

  const fetchFn = createOAuthFetch(REVOCATION_TIMEOUT_MS);
  const authMethod = oauthConfig.tokenEndpointAuthMethod ?? "none";

  for (let i = 0; i < tokens.length; i += REVOCATION_CONCURRENCY) {
    await Promise.all(
      tokens.slice(i, i + REVOCATION_CONCURRENCY).map(async (token) => {
        try {
          const body = new URLSearchParams({
            token: token.refreshToken ?? token.accessToken,
            token_type_hint: token.refreshToken
              ? "refresh_token"
              : "access_token",
          });
          const headers: Record<string, string> = {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          };
          if (authMethod === "client_secret_basic" && clientSecret) {
            const basic = Buffer.from(
              `${encodeURIComponent(clientId).replace(/%20/g, "+")}:${encodeURIComponent(clientSecret).replace(/%20/g, "+")}`,
              "utf8",
            ).toString("base64");
            headers.authorization = `Basic ${basic}`;
          } else {
            body.set("client_id", clientId);
            if (authMethod === "client_secret_post" && clientSecret) {
              body.set("client_secret", clientSecret);
            }
          }
          const res = await fetchFn(revocationEndpoint, {
            method: "POST",
            headers,
            body: body.toString(),
          });
          await res.body?.cancel().catch(() => {});
        } catch {
          // Best-effort RFC 7009 revocation.
        }
      }),
    );
  }
}

export function selectAuthorizationScope(params: {
  configuredScopes: string | null;
  challengeScope: string | null;
  prmScopesSupported: string[];
  asScopesSupported: string[];
}): string | null {
  const source =
    params.configuredScopes ??
    params.challengeScope ??
    (params.prmScopesSupported.length > 0
      ? params.prmScopesSupported.join(" ")
      : null);
  const tokens = source
    ? [...new Set(source.split(/\s+/).filter(Boolean))]
    : [];
  if (
    params.asScopesSupported.includes("offline_access") &&
    !tokens.includes("offline_access")
  ) {
    tokens.push("offline_access");
  }
  return tokens.length > 0 ? tokens.join(" ") : null;
}

export function isValidPublicCimdUrl(rawUrl: string): boolean {
  try {
    validateClientMetadataUrl(rawUrl);
    return !LOCALHOST_HOST_PATTERN.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

export function defaultCanonicalResource(serverUrl: string): string {
  return resourceUrlFromServerUrl(serverUrl).toString();
}

function createOAuthFetch(timeoutMs: number): typeof fetch {
  const secureFetch = createSecureLlmFetch({
    logContext: "ai-gateway-mcp-oauth",
  });
  return (input, init) => {
    let target: string | Request;
    if (typeof input === "string") target = input;
    else if (input instanceof URL) target = input.toString();
    else target = input;
    return secureFetch(target, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
    });
  };
}

async function probeMcpServerChallenge(
  serverUrl: string,
  fetchFn: typeof fetch,
): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  try {
    const response = await fetchFn(serverUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": GATEWAY_MCP_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "server/discover",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion":
              GATEWAY_MCP_PROTOCOL_VERSION,
          },
        },
      }),
    });
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) return extractWWWAuthenticateParams(response);
  } catch {
    // Fall back to RFC 9728 well-known discovery paths.
  }
  return {};
}

function buildTokenMetadata(params: {
  issuer: string;
  tokenEndpoint: string;
  authMethod: GatewayMcpOAuthTokenAuthMethod;
  issSupported: boolean;
}): AuthorizationServerMetadata {
  return {
    issuer: params.issuer,
    authorization_endpoint: params.tokenEndpoint,
    token_endpoint: params.tokenEndpoint,
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: [params.authMethod],
    authorization_response_iss_parameter_supported: params.issSupported,
  };
}

function buildClientInfo(clientId: string, clientSecret: string | null) {
  return clientSecret
    ? { client_id: clientId, client_secret: clientSecret }
    : { client_id: clientId };
}

function toStoredTokenPayload(
  tokens: OAuthTokens,
  issuer: string,
  resource: string,
  fallbackRefreshToken?: string | null,
): GatewayMcpOAuthTokenPayload {
  return {
    v: 1,
    kind: "oauth_token",
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? fallbackRefreshToken ?? null,
    tokenType: tokens.token_type || "Bearer",
    expiresAt: tokens.expires_in
      ? Date.now() + Math.floor(tokens.expires_in * 1000)
      : null,
    scope: tokens.scope?.trim() || null,
    issuer,
    resource,
  };
}

async function validateOAuthEndpointUrl(
  rawUrl: string,
  label: string,
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} is not a valid URL.`,
    );
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} must not contain credentials or a fragment.`,
    );
  }
  try {
    await validateLlmConnectionBaseURL(rawUrl);
  } catch {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} is blocked or invalid.`,
    );
  }
}
