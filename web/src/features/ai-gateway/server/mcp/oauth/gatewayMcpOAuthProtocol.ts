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
import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import {
  createSecureLlmFetch,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import type { NextApiRequest } from "next";
import { z } from "zod/v4";

import { GATEWAY_MCP_PROTOCOL_VERSION } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_OAUTH_CALLBACK_PATH,
  GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import {
  GATEWAY_MCP_DETAIL_TABS,
  type GatewayMcpDetailTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { getCookieName, getCookieOptions } from "@/src/server/utils/cookies";
import { getProductBaseUrl } from "@/src/utils/base-url";

export const GatewayMcpOAuthTokenPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_token"),
  accessToken: z
    .string()
    .min(1)
    .regex(/^[\x21-\x7E]+$/),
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

export type ValidatedOAuthDiscovery = {
  asMetadata: AuthorizationServerMetadata;
  resource: string;
  revocationEndpoint: string | null;
  revocationEndpointAuthMethods: string[] | null;
};

/** @internal */
export const MAX_OAUTH_RESPONSE_BYTES = 512 * 1024;
export const PROACTIVE_REFRESH_MAX_BUFFER_MS = 60_000;

const LOCALHOST_HOST_PATTERN = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
const DEFAULT_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const MAX_TOKEN_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_BEST_EFFORT_REVOCATIONS = 100;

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
    revocationEndpointAuthMethod: null,
    resolvedRegistrationType: null,
    issuer: null,
    authorizationEndpoint: null,
    tokenEndpoint: null,
    revocationEndpoint: null,
    resource: null,
    authorizationResponseIssParameterSupported: false,
  };
}

export function tryDecrypt(
  encrypted: string | null | undefined,
): string | null {
  if (!encrypted) return null;
  try {
    return decrypt(encrypted);
  } catch {
    return null;
  }
}

export function decryptJson<T>(
  encrypted: string | null | undefined,
  schema: z.ZodType<T>,
): T | null {
  const plain = tryDecrypt(encrypted);
  if (!plain) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(plain));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function createOAuthFetch(timeoutMs: number): typeof fetch {
  const secureFetch = createSecureLlmFetch({
    logContext: "ai-gateway-mcp-oauth",
    followRedirects: false,
  });
  const deadline = AbortSignal.timeout(timeoutMs);
  return async (input, init) => {
    const signal = init?.signal
      ? AbortSignal.any([deadline, init.signal])
      : deadline;
    const res = await secureFetch(
      input instanceof URL ? input.toString() : input,
      { ...init, redirect: "manual", signal },
    );
    const contentLength = Number(res.headers.get("content-length"));
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_OAUTH_RESPONSE_BYTES
    ) {
      res.body?.cancel().catch(() => {});
      throw new InvalidRequestError(
        "Upstream OAuth response exceeded maximum allowed size.",
      );
    }
    if (!res.body) return res;

    let received = 0;
    const limiter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > MAX_OAUTH_RESPONSE_BYTES) {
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
    return new Response(res.body.pipeThrough(limiter), {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };
}

export function getOAuthProductUrl(path: string): string {
  return new URL(path.replace(/^\//, ""), getProductBaseUrl()).toString();
}

export const getClientMetadataUrl = () =>
  getOAuthProductUrl(GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH);

export function buildBaseClientMetadata(callbackUrl: string) {
  return {
    client_name: "Langfuse AI Gateway",
    client_uri: getProductBaseUrl().toString().replace(/\/$/, ""),
    redirect_uris: [callbackUrl],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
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

  const tokenType = tokens.token_type?.trim() || "Bearer";
  if (tokenType.toLowerCase() !== "bearer") {
    throw new InvalidRequestError(
      "Upstream authorization server returned an unsupported OAuth token type.",
    );
  }

  const parsed = GatewayMcpOAuthTokenPayloadSchema.safeParse({
    v: 1,
    kind: "oauth_token",
    accessToken: tokens.access_token,
    refreshToken,
    tokenType: "Bearer",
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

export async function validateDiscovery(
  state: OAuthDiscoveryState,
  serverUrl: string,
): Promise<ValidatedOAuthDiscovery> {
  if (!state.resourceMetadata) {
    throw new InvalidRequestError(
      "Could not discover OAuth Protected Resource Metadata (RFC 9728) for this MCP server.",
    );
  }
  validateResourceUrl(serverUrl, state.resourceMetadata.resource);
  const resource = state.resourceMetadata.resource;
  const asMetadata = state.authorizationServerMetadata;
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
  const revocationEndpointAuthMethods =
    "revocation_endpoint_auth_methods_supported" in asMetadata &&
    Array.isArray(asMetadata.revocation_endpoint_auth_methods_supported)
      ? asMetadata.revocation_endpoint_auth_methods_supported.filter(
          (m): m is string => typeof m === "string",
        )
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

  return {
    asMetadata,
    resource,
    revocationEndpoint,
    revocationEndpointAuthMethods,
  };
}

export function rethrowOAuthFlowError(
  error: unknown,
  existingIssuer?: string | null,
): never {
  if (error instanceof InvalidRequestError) throw error;
  if (error instanceof IssuerMismatchError) {
    throw new InvalidRequestError(
      "Authorization server metadata issuer does not match expected issuer.",
    );
  }
  if (error instanceof AuthorizationServerMismatchError) {
    throw new InvalidRequestError(
      `MCP server authorization server does not match the issuer "${existingIssuer ?? ""}" bound to the pre-registered client. Delete and recreate the server (or update the Client ID in Settings) to rebind.`,
    );
  }
  if (error instanceof RegistrationRejectedError) {
    throw new InvalidRequestError(
      `OAuth Dynamic Client Registration failed (HTTP ${error.status}).`,
    );
  }
  if (
    error instanceof Error &&
    error.message.includes("does not support dynamic client registration")
  ) {
    throw new InvalidRequestError(
      "This MCP server's authorization server does not support Client ID Metadata Documents or Dynamic Client Registration. Switch to Pre-registered client in Settings and enter a Client ID.",
    );
  }
  throw new InvalidRequestError(
    "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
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
  const refreshRevocations: Array<{
    value: string;
    hint: "refresh_token" | "access_token";
  }> = [];
  const accessRevocations: Array<{
    value: string;
    hint: "refresh_token" | "access_token";
  }> = [];
  for (const token of tokens) {
    if (token.refreshToken) {
      refreshRevocations.push({
        value: token.refreshToken,
        hint: "refresh_token",
      });
    }
    if (
      (token.expiresAt === null || token.expiresAt > now) &&
      token.accessToken !== token.refreshToken
    ) {
      accessRevocations.push({
        value: token.accessToken,
        hint: "access_token",
      });
    }
  }
  const revocations = [...refreshRevocations, ...accessRevocations].slice(
    0,
    MAX_BEST_EFFORT_REVOCATIONS,
  );
  if (revocations.length === 0) return;

  const authMethod =
    oauthConfig.revocationEndpointAuthMethod ??
    oauthConfig.tokenEndpointAuthMethod ??
    "none";

  for (let i = 0; i < revocations.length; i += 10) {
    const fetchFn = createOAuthFetch(5_000);
    await Promise.all(
      revocations.slice(i, i + 10).map(async ({ value, hint }) => {
        try {
          const body = new URLSearchParams({
            token: value,
            token_type_hint: hint,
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

export async function assertSafeOAuthEndpointUrl(
  rawUrl: string,
  label: string,
  prefix = "Discovered OAuth",
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidRequestError(`${prefix} ${label} is not a valid URL.`);
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new InvalidRequestError(
      `${prefix} ${label} must not contain credentials or a fragment.`,
    );
  }
  try {
    assertSecureTokenEndpoint(rawUrl);
  } catch {
    throw new InvalidRequestError(
      `${prefix} ${label} must use HTTPS (or localhost).`,
    );
  }
  await validateLlmConnectionBaseURL(rawUrl).catch(() => {
    throw new InvalidRequestError(`${prefix} ${label} is blocked or invalid.`);
  });
}

const OAuthFlowCookieSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  orgId: z.string().min(1),
  serverId: z.string().min(1),
  tab: z.enum([
    GATEWAY_MCP_DETAIL_TABS.connect,
    GATEWAY_MCP_DETAIL_TABS.settings,
  ]),
  returnPath: z.string().min(1).optional(),
});
export type OAuthFlowCookie = z.infer<typeof OAuthFlowCookieSchema>;

export function sanitizeMcpOAuthReturnPath(
  organizationId: string,
  rawPath: string | undefined,
): string | undefined {
  if (!rawPath) return undefined;
  const trimmed = rawPath.trim();
  const expectedPrefix = `/organization/${encodeURIComponent(organizationId)}/ai-gateway/mcp`;
  if (!trimmed.startsWith(expectedPrefix) || trimmed.startsWith("//")) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed, "http://langfuse.invalid");
    if (
      parsed.origin !== "http://langfuse.invalid" ||
      !parsed.pathname.startsWith(expectedPrefix)
    ) {
      return undefined;
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}

export function buildMcpOAuthRedirectPath(params: {
  organizationId: string;
  serverId: string;
  tab?: Extract<GatewayMcpDetailTab, "connect" | "settings">;
  returnPath?: string;
  query: Record<string, string>;
}): string {
  const basePath =
    params.returnPath ??
    buildGatewayMcpServerPath(params.organizationId, params.serverId, {
      tab: params.tab ?? GATEWAY_MCP_DETAIL_TABS.connect,
    });
  const url = new URL(basePath, "http://langfuse.invalid");
  if (params.returnPath) {
    url.searchParams.set("oauth_server", params.serverId);
  }
  for (const [key, value] of Object.entries(params.query)) {
    url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}`;
}

export const isForbiddenError = (error: unknown): error is Error =>
  error instanceof ForbiddenError ||
  (error instanceof TRPCError && error.code === "FORBIDDEN");

export function isSameOriginJsonPost(req: NextApiRequest): boolean {
  const ct = req.headers["content-type"];
  if (
    typeof ct !== "string" ||
    !ct.toLowerCase().startsWith("application/json")
  ) {
    return false;
  }
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string" && site !== "same-origin" && site !== "none") {
    return false;
  }
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !origin) return false;
  try {
    return new URL(origin).origin === getProductBaseUrl().origin;
  } catch {
    return false;
  }
}

export function parseSingleQueryParam(
  value: string | string[] | undefined,
): { ok: true; present: boolean; value: string | undefined } | { ok: false } {
  if (Array.isArray(value)) return { ok: false };
  return { ok: true, present: value !== undefined, value };
}

/** @internal */
export const getFlowCookieName = () => getCookieName("lf_gw_mcp_flow");

export function readFlowCookie(req: NextApiRequest): OAuthFlowCookie | null {
  return decryptJson(req.cookies[getFlowCookieName()], OAuthFlowCookieSchema);
}

export function serializeFlowCookie(entry: OAuthFlowCookie | null): string {
  const opts = getCookieOptions();
  const callbackPath = new URL(
    getOAuthProductUrl(GATEWAY_MCP_OAUTH_CALLBACK_PATH),
  ).pathname;
  const value = entry ? encodeURIComponent(encrypt(JSON.stringify(entry))) : "";
  return [
    `${getFlowCookieName()}=${value}`,
    `Path=${callbackPath}`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${entry ? 600 : 0}`,
    ...(opts.domain ? [`Domain=${opts.domain}`] : []),
    ...(opts.secure ? ["Secure"] : []),
  ].join("; ");
}
