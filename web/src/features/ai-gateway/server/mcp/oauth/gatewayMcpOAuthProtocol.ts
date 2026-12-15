import {
  assertSecureTokenEndpoint,
  type AuthorizationServerMetadata,
  AuthorizationServerMismatchError,
  checkResourceAllowed,
  extractWWWAuthenticateParams,
  IssuerMismatchError,
  type OAuthDiscoveryState,
  type OAuthTokens,
  RegistrationRejectedError,
  resourceUrlFromServerUrl,
  validateClientMetadataUrl,
} from "@modelcontextprotocol/client";
import { InvalidRequestError } from "@langfuse/shared";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import {
  createSecureLlmFetch,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import { GATEWAY_MCP_PROTOCOL_VERSION } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { getProductBaseUrl } from "@/src/utils/base-url";

const GatewayMcpOAuthTokenPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_token"),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
  tokenType: z.string().min(1),
  expiresAt: z.number().int().positive().nullable(),
  refreshAt: z.number().int().positive().nullable().optional(),
  scope: z.string().nullable(),
  issuer: z.string().min(1),
  resource: z.string().min(1).optional(),
});

export type GatewayMcpOAuthTokenPayload = z.infer<
  typeof GatewayMcpOAuthTokenPayloadSchema
>;

export function defaultStoredOAuthConfig(
  registrationMode: "automatic" | "static",
): GatewayMcpStoredOAuthConfig {
  return {
    registrationMode,
    clientId: null,
    hasClientSecret: false,
    scopes: null,
    tokenUrlOverride: null,
    tokenEndpointAuthMethod: null,
    resolvedRegistrationType: null,
    issuer: null,
    authorizationEndpoint: null,
    tokenEndpoint: null,
    revocationEndpoint: null,
    resource: null,
    authorizationResponseIssParameterSupported: false,
  };
}

export function encryptOAuthClientSecret(secret: string): string {
  return encrypt(secret);
}

export function decryptOAuthClientSecret(
  encrypted: string | null,
): string | null {
  if (!encrypted) return null;
  try {
    return decrypt(encrypted);
  } catch {
    return null;
  }
}

export function encryptUserOAuthToken(
  payload: GatewayMcpOAuthTokenPayload,
): string {
  return encrypt(JSON.stringify(payload));
}

export function decryptUserOAuthToken(
  encrypted: string | null,
): GatewayMcpOAuthTokenPayload | null {
  if (!encrypted) return null;
  try {
    const parsed = GatewayMcpOAuthTokenPayloadSchema.safeParse(
      JSON.parse(decrypt(encrypted)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const OAUTH_CLIENT_NAME = "Langfuse AI Gateway";
const REVOCATION_TIMEOUT_MS = 5_000;
const REVOCATION_CONCURRENCY = 10;
/** @internal */
export const MAX_OAUTH_RESPONSE_BYTES = 512 * 1024;
const LOCALHOST_HOST_PATTERN = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

export type ValidatedOAuthDiscovery = {
  asMetadata: AuthorizationServerMetadata;
  resource: string;
  revocationEndpoint: string | null;
};

export function createOAuthFetch(timeoutMs: number): typeof fetch {
  const secureFetch = createSecureLlmFetch({
    logContext: "ai-gateway-mcp-oauth",
    followRedirects: false,
  });
  return async (input, init) => {
    const response = await secureFetch(
      input instanceof URL ? input.toString() : input,
      {
        ...init,
        redirect: "manual",
        signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      },
    );
    return withBoundedResponseBody(response, MAX_OAUTH_RESPONSE_BYTES);
  };
}

function withBoundedResponseBody(
  response: Response,
  maxBytes: number,
): Response {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    response.body?.cancel().catch(() => {});
    throw new InvalidRequestError(
      "Upstream OAuth response exceeded maximum allowed size.",
    );
  }
  if (!response.body) return response;

  let received = 0;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        controller.error(
          new InvalidRequestError(
            "Upstream OAuth response exceeded maximum allowed size.",
          ),
        );
        return;
      }
      controller.enqueue(chunk);
    },
  });
  return new Response(response.body.pipeThrough(limiter), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export function buildBaseClientMetadata(callbackUrl: string) {
  return {
    client_name: OAUTH_CLIENT_NAME,
    client_uri: getProductBaseUrl().toString().replace(/\/$/, ""),
    redirect_uris: [callbackUrl],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

export function buildClientInfo(clientId: string, clientSecret: string | null) {
  return clientSecret
    ? { client_id: clientId, client_secret: clientSecret }
    : { client_id: clientId };
}

export function isValidPublicCimdUrl(rawUrl: string): boolean {
  try {
    validateClientMetadataUrl(rawUrl);
    return !LOCALHOST_HOST_PATTERN.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

const PROACTIVE_REFRESH_MAX_BUFFER_MS = 60_000;
const DEFAULT_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

export function toStoredTokenPayload(
  tokens: OAuthTokens,
  issuer: string,
  resource: string,
  fallbackRefreshToken?: string | null,
): GatewayMcpOAuthTokenPayload {
  const now = Date.now();
  const refreshToken = tokens.refresh_token ?? fallbackRefreshToken ?? null;
  const lifetimeMs = tokens.expires_in
    ? Math.max(1_000, Math.floor(tokens.expires_in * 1000))
    : null;
  const expiresAt = lifetimeMs ? now + lifetimeMs : null;
  let refreshAt: number | null = null;
  if (lifetimeMs) {
    refreshAt =
      now +
      lifetimeMs -
      Math.min(PROACTIVE_REFRESH_MAX_BUFFER_MS, Math.floor(lifetimeMs / 2));
  } else if (refreshToken) {
    refreshAt = now + DEFAULT_REFRESH_INTERVAL_MS;
  }
  return {
    v: 1,
    kind: "oauth_token",
    accessToken: tokens.access_token,
    refreshToken,
    tokenType: tokens.token_type || "Bearer",
    expiresAt,
    refreshAt,
    scope: tokens.scope?.trim() || null,
    issuer,
    resource,
  };
}

export async function probeMcpChallenge(
  serverUrl: string,
  fetchFn: typeof fetch,
  serverOrigin: string,
): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  try {
    const res = await fetchFn(serverUrl, {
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
    await res.body?.cancel().catch(() => {});
    if (res.status === 401) {
      const challenge = extractWWWAuthenticateParams(res);
      if (
        challenge.resourceMetadataUrl &&
        challenge.resourceMetadataUrl.origin !== serverOrigin
      ) {
        throw new InvalidRequestError(
          "MCP server returned a resource_metadata URL whose origin does not match the MCP server.",
        );
      }
      return challenge;
    }
  } catch (error) {
    if (error instanceof InvalidRequestError) throw error;
  }
  return {};
}

export function validateResourceUrl(serverUrl: string, resource?: string): URL {
  if (!resource) {
    throw new InvalidRequestError(
      "MCP Protected Resource Metadata is missing resource.",
    );
  }
  const parsed = new URL(resource);
  if (parsed.origin !== new URL(serverUrl).origin) {
    throw new InvalidRequestError(
      "MCP Protected Resource Metadata resource origin does not match the MCP server.",
    );
  }
  if (
    !checkResourceAllowed({
      requestedResource: resourceUrlFromServerUrl(serverUrl),
      configuredResource: resource,
    })
  ) {
    throw new InvalidRequestError(
      "MCP Protected Resource Metadata resource does not match the MCP server URL.",
    );
  }
  return parsed;
}

export async function validateDiscovery(
  state: OAuthDiscoveryState,
  serverUrl: string,
  options?: { requirePkce?: boolean },
): Promise<ValidatedOAuthDiscovery> {
  const requirePkce = options?.requirePkce ?? true;
  if (!state.resourceMetadata) {
    throw new InvalidRequestError(
      "Could not discover OAuth Protected Resource Metadata (RFC 9728) for this MCP server.",
    );
  }
  const resource = validateResourceUrl(
    serverUrl,
    state.resourceMetadata.resource,
  ).toString();
  const asMetadata = state.authorizationServerMetadata;
  if (!asMetadata) {
    throw new InvalidRequestError(
      "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
    );
  }
  if (
    requirePkce &&
    !asMetadata.code_challenge_methods_supported?.includes("S256")
  ) {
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
    ["authorization server issuer", asMetadata.issuer],
    ["authorization_endpoint", asMetadata.authorization_endpoint],
    ["token_endpoint", asMetadata.token_endpoint],
    ["registration_endpoint", asMetadata.registration_endpoint],
    ["revocation_endpoint", revocationEndpoint],
  ] as const) {
    if (url) await assertSafeOAuthEndpointUrl(url, label);
  }

  return { asMetadata, resource, revocationEndpoint };
}

const OAUTH_FLOW_ERROR_RULES: ReadonlyArray<{
  match: (error: unknown) => boolean;
  message: (error: unknown, existingIssuer?: string | null) => string;
}> = [
  {
    match: (error) => error instanceof IssuerMismatchError,
    message: () =>
      "Authorization server metadata issuer does not match expected issuer.",
  },
  {
    match: (error) => error instanceof AuthorizationServerMismatchError,
    message: (_error, existingIssuer) =>
      `MCP server authorization server does not match the issuer "${existingIssuer ?? ""}" bound to the pre-registered client. Delete and recreate the server (or update the Client ID in Settings) to rebind.`,
  },
  {
    match: (error) => error instanceof RegistrationRejectedError,
    message: (error) =>
      `OAuth Dynamic Client Registration failed (HTTP ${(error as RegistrationRejectedError).status}).`,
  },
  {
    match: (error) =>
      error instanceof Error &&
      error.message.includes("does not support dynamic client registration"),
    message: () =>
      "This MCP server's authorization server does not support Client ID Metadata Documents or Dynamic Client Registration. Switch to Pre-registered client in Settings and enter a Client ID.",
  },
];

export function rethrowOAuthFlowError(
  error: unknown,
  existingIssuer?: string | null,
): never {
  if (error instanceof InvalidRequestError) throw error;
  const matched = OAUTH_FLOW_ERROR_RULES.find((rule) => rule.match(error));
  throw new InvalidRequestError(
    matched
      ? matched.message(error, existingIssuer)
      : "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
  );
}

export async function revokeTokensBestEffort(
  oauthConfig: GatewayMcpStoredOAuthConfig,
  clientSecret: string | null,
  tokens: readonly GatewayMcpOAuthTokenPayload[],
): Promise<void> {
  const { revocationEndpoint, clientId } = oauthConfig;
  if (!revocationEndpoint || !clientId || tokens.length === 0) return;

  try {
    assertSecureTokenEndpoint(revocationEndpoint);
  } catch {
    return;
  }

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
            const enc = (v: string) =>
              encodeURIComponent(v).replace(/%20/g, "+");
            headers.authorization = `Basic ${Buffer.from(`${enc(clientId)}:${enc(clientSecret)}`, "utf8").toString("base64")}`;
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

async function assertSafeOAuthEndpointUrl(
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
    assertSecureTokenEndpoint(rawUrl);
  } catch {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} must use HTTPS (or localhost).`,
    );
  }
  await validateLlmConnectionBaseURL(rawUrl).catch(() => {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} is blocked or invalid.`,
    );
  });
}
