import { env } from "@/src/env.mjs";
import { getProductBaseUrl } from "@/src/utils/base-url";

/** ACCESS_TOKEN_PREFIX starts every OAuth access token, so the public API can tell them from API keys without a lookup. */
export const ACCESS_TOKEN_PREFIX = "lf_oat_";

/** REFRESH_TOKEN_PREFIX starts every OAuth refresh token. */
export const REFRESH_TOKEN_PREFIX = "lf_ort_";

export function isOAuthAccessToken(token: string): boolean {
  return token.startsWith(ACCESS_TOKEN_PREFIX);
}

/** OAUTH_MOUNT_PATH is where the authorization server's endpoints are served. */
export const OAUTH_MOUNT_PATH = "/api/oauth";

export function isOAuthServerEnabled(): boolean {
  return env.LANGFUSE_OAUTH_SERVER_ENABLED === "true";
}

/** getIssuer is the authorization server's issuer: the product base URL without a trailing slash. */
export function getIssuer(): string {
  return getProductBaseUrl().href.replace(/\/$/, "");
}

/** getApiResource is the audience of access tokens for the Langfuse API. */
export function getApiResource(): string {
  return `${getIssuer()}/api/public`;
}

/** withBasePath prefixes an app path with NEXT_PUBLIC_BASE_PATH, for URLs the browser follows from a server redirect. */
export function withBasePath(path: string): string {
  return `${env.NEXT_PUBLIC_BASE_PATH ?? ""}${path}`;
}

/** getMcpResource is the audience of access tokens for the MCP endpoint; tokens for it are not accepted elsewhere. */
export function getMcpResource(): string {
  return `${getIssuer()}/api/public/mcp`;
}

/** getMcpResourceMetadataUrl is the MCP endpoint's protected resource metadata (RFC 9728), with the well-known segment after the host. */
export function getMcpResourceMetadataUrl(): string {
  const resource = new URL(getMcpResource());
  return `${resource.origin}/.well-known/oauth-protected-resource${resource.pathname}`;
}

/** interactionPath is the entry point the provider sends the browser to for sign-in and consent. */
export function interactionPath(uid: string): string {
  return withBasePath(`${OAUTH_MOUNT_PATH}/interaction/${uid}`);
}

/** consentPagePath is the page that shows the consent screen for an interaction. */
export function consentPagePath(uid: string): string {
  return withBasePath(`/oauth/consent/${uid}`);
}
