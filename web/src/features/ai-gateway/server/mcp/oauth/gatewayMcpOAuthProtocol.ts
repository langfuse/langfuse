import {
  assertSecureTokenEndpoint,
  type AuthorizationServerMetadata,
  AuthorizationServerMismatchError,
  checkResourceAllowed,
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
  IssuerMismatchError,
  type OAuthDiscoveryState,
  type OAuthTokens,
  RegistrationRejectedError,
  resourceUrlFromServerUrl,
  validateClientMetadataUrl,
} from "@modelcontextprotocol/client";
import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import {
  createSecureLlmFetch,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import type { NextApiRequest } from "next";
import { z } from "zod/v4";

import { env } from "@/src/env.mjs";
import { GATEWAY_MCP_PROTOCOL_VERSION } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_OAUTH_CALLBACK_PATH,
  GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { getProductBaseUrl } from "@/src/utils/base-url";

const SAFE_TOKEN_PATTERN = /^[^\r\n\x00-\x1f\x7f]+$/;

const GatewayMcpOAuthTokenPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_token"),
  accessToken: z.string().min(1).regex(SAFE_TOKEN_PATTERN),
  refreshToken: z.string().min(1).nullable(),
  tokenType: z.string().min(1),
  expiresAt: z.number().int().positive().nullable(),
  refreshAt: z.number().int().positive().nullable().optional(),
  scope: z.string().nullable(),
  issuer: z.string().min(1),
  resource: z.string().min(1),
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
export const PROACTIVE_REFRESH_MAX_BUFFER_MS = 60_000;
const DEFAULT_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const MAX_TOKEN_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;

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
  const deadlineSignal = AbortSignal.timeout(timeoutMs);
  return async (input, init) => {
    const signal = init?.signal
      ? AbortSignal.any([deadlineSignal, init.signal])
      : deadlineSignal;
    const response = await secureFetch(
      input instanceof URL ? input.toString() : input,
      { ...init, redirect: "manual", signal },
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

function buildProductUrl(path: string): string {
  const productUrl = getProductBaseUrl();
  const base = productUrl.toString().replace(/\/$/, "");
  const basePath = (env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
  const productPath = productUrl.pathname.replace(/\/$/, "");
  const suffix =
    basePath && productPath !== basePath && !productPath.endsWith(basePath)
      ? basePath
      : "";
  return `${base}${suffix}${path}`;
}

export function getCallbackUrl(): string {
  return buildProductUrl(GATEWAY_MCP_OAUTH_CALLBACK_PATH);
}

export function getClientMetadataUrl(): string {
  return buildProductUrl(GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH);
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

export function toStoredTokenPayload(
  tokens: OAuthTokens,
  issuer: string,
  resource: string,
  fallbackRefreshToken?: string | null,
): GatewayMcpOAuthTokenPayload {
  const now = Date.now();
  const refreshToken =
    tokens.refresh_token?.trim() || fallbackRefreshToken || null;
  let expiresAt: number | null = null;
  let refreshAt: number | null = null;

  if (
    typeof tokens.expires_in === "number" &&
    Number.isFinite(tokens.expires_in)
  ) {
    if (tokens.expires_in <= 0) {
      expiresAt = now;
      refreshAt = now;
    } else {
      const lifetimeMs = Math.min(
        MAX_TOKEN_LIFETIME_MS,
        Math.max(1_000, Math.floor(tokens.expires_in * 1000)),
      );
      expiresAt = now + lifetimeMs;
      refreshAt =
        now +
        lifetimeMs -
        Math.min(PROACTIVE_REFRESH_MAX_BUFFER_MS, Math.floor(lifetimeMs / 2));
    }
  } else if (refreshToken) {
    refreshAt = now + DEFAULT_REFRESH_INTERVAL_MS;
  }

  const parsed = GatewayMcpOAuthTokenPayloadSchema.safeParse({
    v: 1,
    kind: "oauth_token",
    accessToken: tokens.access_token,
    refreshToken,
    tokenType: tokens.token_type?.trim() || "Bearer",
    expiresAt,
    refreshAt,
    scope: tokens.scope?.trim() || null,
    issuer,
    resource,
  });
  if (!parsed.success) {
    throw new InvalidRequestError(
      "Upstream authorization server returned an invalid OAuth token payload.",
    );
  }
  return parsed.data;
}

export function matchesServerResource(
  tokenResource: string | null | undefined,
  serverUrl: string,
): boolean {
  if (!tokenResource) return false;
  try {
    return (
      new URL(tokenResource).origin === new URL(serverUrl).origin &&
      checkResourceAllowed({
        requestedResource: resourceUrlFromServerUrl(serverUrl),
        configuredResource: tokenResource,
      })
    );
  } catch {
    return false;
  }
}

export function isValidUserTokenForServer(
  token: GatewayMcpOAuthTokenPayload | null | undefined,
  oauthConfig: GatewayMcpStoredOAuthConfig | null | undefined,
  serverUrl: string,
): token is GatewayMcpOAuthTokenPayload {
  return Boolean(
    token &&
    oauthConfig?.issuer &&
    token.issuer === oauthConfig.issuer &&
    matchesServerResource(token.resource, serverUrl),
  );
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

/** @internal */
export async function discoverOAuthServerMetadata(
  serverUrl: string,
  options?: { requirePkce?: boolean; timeoutMs?: number },
): Promise<ValidatedOAuthDiscovery & { issuer: string }> {
  const fetchFn = createOAuthFetch(options?.timeoutMs ?? 10_000);
  const challenge = await probeMcpChallenge(
    serverUrl,
    fetchFn,
    new URL(serverUrl).origin,
  );
  let info;
  try {
    info = await discoverOAuthServerInfo(serverUrl, {
      resourceMetadataUrl: challenge.resourceMetadataUrl,
      fetchFn,
    });
  } catch (error) {
    rethrowOAuthFlowError(error);
  }
  const validated = await validateDiscovery(
    {
      authorizationServerUrl: String(info.authorizationServerUrl),
      resourceMetadata: info.resourceMetadata,
      authorizationServerMetadata: info.authorizationServerMetadata,
    },
    serverUrl,
    options,
  );
  return { issuer: validated.asMetadata.issuer, ...validated };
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
    await assertSafeOAuthEndpointUrl(revocationEndpoint, "revocation_endpoint");
  } catch {
    return;
  }

  const now = Date.now();
  const revocations: Array<{
    value: string;
    hint: "refresh_token" | "access_token";
  }> = [];
  for (const token of tokens) {
    if (token.refreshToken) {
      revocations.push({ value: token.refreshToken, hint: "refresh_token" });
    }
    const accessUnexpired = token.expiresAt === null || token.expiresAt > now;
    if (accessUnexpired && token.accessToken !== token.refreshToken) {
      revocations.push({ value: token.accessToken, hint: "access_token" });
    }
  }
  if (revocations.length === 0) return;

  const fetchFn = createOAuthFetch(REVOCATION_TIMEOUT_MS);
  const authMethod = oauthConfig.tokenEndpointAuthMethod ?? "none";

  for (let i = 0; i < revocations.length; i += REVOCATION_CONCURRENCY) {
    await Promise.all(
      revocations.slice(i, i + REVOCATION_CONCURRENCY).map(async (item) => {
        try {
          const body = new URLSearchParams({
            token: item.value,
            token_type_hint: item.hint,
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

// --- HTTP Route Helpers (CSRF, Query Parsing, Single Flow Cookie) ---

const FLOW_COOKIE_MAX_AGE_SECONDS = 10 * 60;

const OAuthFlowCookieSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  orgId: z.string().min(1),
  serverId: z.string().min(1),
  tab: z.enum([
    GATEWAY_MCP_DETAIL_TABS.connect,
    GATEWAY_MCP_DETAIL_TABS.settings,
  ]),
});
export type OAuthFlowCookie = z.infer<typeof OAuthFlowCookieSchema>;

export function isForbiddenError(error: unknown): error is Error {
  return (
    error instanceof ForbiddenError ||
    (error instanceof TRPCError && error.code === "FORBIDDEN")
  );
}

export function isSameOriginJsonPost(req: NextApiRequest): boolean {
  const contentType = req.headers["content-type"];
  if (
    typeof contentType !== "string" ||
    !contentType.toLowerCase().startsWith("application/json")
  ) {
    return false;
  }
  const secFetchSite = req.headers["sec-fetch-site"];
  if (
    typeof secFetchSite === "string" &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none"
  ) {
    return false;
  }
  const originHeader = req.headers.origin;
  if (typeof originHeader !== "string" || originHeader.length === 0) {
    return false;
  }
  try {
    return new URL(originHeader).origin === getProductBaseUrl().origin;
  } catch {
    return false;
  }
}

export function parseSingleQueryParam(
  value: string | string[] | undefined,
): { ok: true; present: boolean; value: string | undefined } | { ok: false } {
  if (Array.isArray(value)) return { ok: false };
  return value === undefined
    ? { ok: true, present: false, value: undefined }
    : { ok: true, present: true, value };
}

/** @internal */
export function getFlowCookieName(): string {
  const isHttps = new URL(getCallbackUrl()).protocol === "https:";
  return isHttps ? "__Secure-lf_gw_mcp_flow" : "lf_gw_mcp_flow";
}

export function readFlowCookie(req: NextApiRequest): OAuthFlowCookie | null {
  const raw = req.cookies[getFlowCookieName()];
  if (!raw) return null;
  try {
    const parsed = OAuthFlowCookieSchema.safeParse(JSON.parse(decrypt(raw)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function serializeFlowCookie(entry: OAuthFlowCookie | null): string {
  const callbackUrl = new URL(getCallbackUrl());
  const isHttps = callbackUrl.protocol === "https:";
  const value = entry ? encodeURIComponent(encrypt(JSON.stringify(entry))) : "";
  const maxAge = entry ? FLOW_COOKIE_MAX_AGE_SECONDS : 0;
  return [
    `${getFlowCookieName()}=${value}`,
    `Path=${callbackUrl.pathname}`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
    ...(isHttps ? ["Secure"] : []),
  ].join("; ");
}
