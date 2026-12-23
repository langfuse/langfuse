import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";

import { env } from "@/src/env.mjs";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { getProductBaseUrl } from "@/src/utils/base-url";

// The prefixes let APIs tell OAuth tokens from API keys without a lookup.
export const ACCESS_TOKEN_PREFIX = "lf_oat_";
export const REFRESH_TOKEN_PREFIX = "lf_ort_";

export const OAUTH_MOUNT_PATH = "/api/oauth";

/** OAUTH_GRANT_KEY_PREFIX names a grant where an API key id is expected, as in rate limits and the gateway's resolve context. */
export const OAUTH_GRANT_KEY_PREFIX = "oauth-grant:";

/**
 * hashOAuthCredential is how tokens and codes are stored: the salted SHA-256
 * API keys use, which the AI gateway also derives. They are 256 random bits,
 * so a fast hash cannot be brute-forced.
 */
export function hashOAuthCredential(value: string): string {
  return createShaHash(value, env.SALT);
}

export function isOAuthAccessToken(token: string): boolean {
  return token.startsWith(ACCESS_TOKEN_PREFIX);
}

/** presentsOAuthAccessToken tells whether an Authorization header carries an OAuth access token, so errors can answer in OAuth terms. */
export function presentsOAuthAccessToken(header: string | undefined): boolean {
  const credential = parseAuthorizationHeader(header);
  return credential.kind === "bearer" && isOAuthAccessToken(credential.token);
}

export function isOAuthServerEnabled(): boolean {
  return env.LANGFUSE_OAUTH_SERVER_ENABLED === "true";
}

export function getIssuer(): string {
  return getProductBaseUrl().href.replace(/\/$/, "");
}

/** getMcpResource is the audience of tokens for the MCP server. */
export function getMcpResource(): string {
  return `${getIssuer()}/api/public/mcp`;
}

/** getGatewayResource is the audience of tokens for the AI gateway, wherever it is deployed. */
export function getGatewayResource(): string {
  return `${getIssuer()}/ai-gateway`;
}

/**
 * getMcpResourceMetadataUrl is where the 401 challenge points MCP clients
 * (RFC 9728 §5.1): below the issuer, so it is served under a base path too.
 * Without one it is also the RFC's default location.
 */
export function getMcpResourceMetadataUrl(): string {
  return `${getIssuer()}/.well-known/oauth-protected-resource/api/public/mcp`;
}

export function withBasePath(path: string): string {
  return `${env.NEXT_PUBLIC_BASE_PATH ?? ""}${path}`;
}

export function interactionPath(uid: string): string {
  return withBasePath(
    `${OAUTH_MOUNT_PATH}/interaction/${encodeURIComponent(uid)}`,
  );
}

export function consentPagePath(uid: string): string {
  return withBasePath(`/oauth/consent/${encodeURIComponent(uid)}`);
}
