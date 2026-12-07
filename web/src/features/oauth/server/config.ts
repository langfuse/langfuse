import { env } from "@/src/env.mjs";
import { getProductBaseUrl } from "@/src/utils/base-url";

/** MCP_RESOURCE_PATH is the protected resource OAuth access tokens are issued for. */
const MCP_RESOURCE_PATH = "/api/public/mcp";

/**
 * OAUTH_SCOPES are the scopes clients may request. `mcp:read` and `mcp:write`
 * ask for that access; `mcp` leaves the choice to the user at consent. Tokens
 * report the granted access as `mcp:read` or `mcp:write`.
 */
export const OAUTH_SCOPES = ["mcp", "mcp:read", "mcp:write"] as const;

/** MCP_CHALLENGE_SCOPE is the scope the MCP resource's 401 challenge asks clients to request. */
export const MCP_CHALLENGE_SCOPE = "mcp";

/** OAuthAccess is the ceiling a grant caps its tokens to. */
export type OAuthAccess = "read" | "write";

/** grantedScope is the scope a token reports for the access the user granted. */
export function grantedScope(access: OAuthAccess): string {
  return `mcp:${access}`;
}

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;
/** REFRESH_TOKEN_REUSE_GRACE_SECONDS tolerates clients that race two refreshes with the same token. */
export const REFRESH_TOKEN_REUSE_GRACE_SECONDS = 60;

export function isOAuthServerEnabled(): boolean {
  return env.LANGFUSE_OAUTH_SERVER_ENABLED === "true";
}

/** getIssuer is the authorization server's issuer: the product base URL without a trailing slash. */
export function getIssuer(): string {
  return getProductBaseUrl().href.replace(/\/$/, "");
}

export function getMcpResourceUrl(): string {
  return `${getIssuer()}${MCP_RESOURCE_PATH}`;
}

/** getMcpResourceMetadataUrl is the RFC 9728 metadata URL for the MCP resource, advertised in its 401 challenge. */
export function getMcpResourceMetadataUrl(): string {
  return `${getIssuer()}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
}

/** getAuthorizationServerMetadata is the RFC 8414 document clients discover endpoints from. */
export function getAuthorizationServerMetadata() {
  const issuer = getIssuer();
  return {
    issuer,
    authorization_endpoint: `${issuer}/api/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    scopes_supported: [...OAUTH_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}

/** getMcpProtectedResourceMetadata is the RFC 9728 document naming the MCP resource's authorization server. */
export function getMcpProtectedResourceMetadata() {
  return {
    resource: getMcpResourceUrl(),
    authorization_servers: [getIssuer()],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Langfuse MCP",
  };
}
