import { publicKeyPrefix, secretKeyPrefix } from "@langfuse/shared";
import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";

import { env } from "@/src/env.mjs";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { getProductBaseUrl } from "@/src/utils/base-url";

export const OAUTH_MOUNT_PATH = "/api/oauth";

/** The paths of the protected resources below the issuer. */
export const MCP_RESOURCE_PATH = "/api/public/mcp";
export const GATEWAY_RESOURCE_PATH = "/ai-gateway";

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

/** isOAuthAccessToken tells whether a bearer token may be an OAuth access token rather than an API key, which starts with a Langfuse key prefix. */
export function isOAuthAccessToken(token: string): boolean {
  return (
    !token.startsWith(publicKeyPrefix) && !token.startsWith(secretKeyPrefix)
  );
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
  return `${getIssuer()}${MCP_RESOURCE_PATH}`;
}

/** getGatewayResource is the audience of tokens for the AI gateway, wherever it is deployed. */
export function getGatewayResource(): string {
  return `${getIssuer()}${GATEWAY_RESOURCE_PATH}`;
}

/**
 * getMcpResourceMetadataUrl is where the 401 challenge points MCP clients
 * (RFC 9728 §5.1): below the issuer, so it is served under a base path too.
 * Without one it is also the RFC's default location.
 */
export function getMcpResourceMetadataUrl(): string {
  return `${getIssuer()}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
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

/** InteractionMismatchError means the browser's interaction cookie belongs to another request or account than the page. */
export class InteractionMismatchError extends Error {}
