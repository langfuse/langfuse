import { hash } from "crypto";

import { env } from "@/src/env.mjs";
import { getProductBaseUrl } from "@/src/utils/base-url";

export const OAUTH_MOUNT_PATH = "/api/oauth";

/** The paths of the protected resources below the issuer. */
const MCP_RESOURCE_PATH = "/api/public/mcp";
const GATEWAY_RESOURCE_PATH = "/ai-gateway";

/**
 * hashOAuthCredential is how tokens and codes are stored. They are 256 random
 * bits, so a plain SHA-256 needs neither a salt nor a slow hash.
 */
export function hashOAuthCredential(value: string): string {
  return hash("sha256", value);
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
