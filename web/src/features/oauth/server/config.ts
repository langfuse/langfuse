import { env } from "@/src/env.mjs";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { getProductBaseUrl } from "@/src/utils/base-url";

// The prefixes let the public API tell OAuth tokens from API keys without a lookup.
export const ACCESS_TOKEN_PREFIX = "lf_oat_";
export const REFRESH_TOKEN_PREFIX = "lf_ort_";

export const OAUTH_MOUNT_PATH = "/api/oauth";

export function isOAuthAccessToken(token: string): boolean {
  return token.startsWith(ACCESS_TOKEN_PREFIX);
}

/** presentsOAuthAccessToken tells whether an Authorization header carries an OAuth access token, so errors can answer in OAuth terms. */
export function presentsOAuthAccessToken(header: string | undefined): boolean {
  const credential = parseAuthorizationHeader(header);
  return credential.kind === "bearer" && isOAuthAccessToken(credential.token);
}

/** OAUTH_INVALID_TOKEN_CHALLENGE is the RFC 6750 challenge for a missing, expired or revoked access token. */
export const OAUTH_INVALID_TOKEN_CHALLENGE = 'Bearer error="invalid_token"';

export function isOAuthServerEnabled(): boolean {
  return env.LANGFUSE_OAUTH_SERVER_ENABLED === "true";
}

export function getIssuer(): string {
  return getProductBaseUrl().href.replace(/\/$/, "");
}

/** getApiResource is the audience of tokens for the public API. */
export function getApiResource(): string {
  return `${getIssuer()}/api/public`;
}

/** getMcpResource is the audience of tokens for the MCP endpoint. */
export function getMcpResource(): string {
  return `${getIssuer()}/api/public/mcp`;
}

/** getGatewayResource is the audience of tokens the AI gateway accepts. It names the gateway, wherever it is deployed. */
export function getGatewayResource(): string {
  return `${getIssuer()}/ai-gateway`;
}

/** getMcpResourceMetadataUrl follows RFC 9728: the well-known segment goes between host and path. */
export function getMcpResourceMetadataUrl(): string {
  const resource = new URL(getMcpResource());
  return `${resource.origin}/.well-known/oauth-protected-resource${resource.pathname}`;
}

export function withBasePath(path: string): string {
  return `${env.NEXT_PUBLIC_BASE_PATH ?? ""}${path}`;
}

export function interactionPath(uid: string): string {
  return withBasePath(`${OAUTH_MOUNT_PATH}/interaction/${uid}`);
}

export function consentPagePath(uid: string): string {
  return withBasePath(`/oauth/consent/${uid}`);
}
