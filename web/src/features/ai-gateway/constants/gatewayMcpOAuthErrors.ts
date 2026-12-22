const GATEWAY_MCP_OAUTH_ERROR_MESSAGES = {
  access_denied: "OAuth authorization was cancelled or denied at the provider.",
  discovery_failed:
    "Could not discover OAuth metadata from this MCP server. Check the server URL and try again.",
  pkce_unsupported:
    "The upstream authorization server does not advertise PKCE S256 support.",
  registration_unsupported:
    "The upstream authorization server does not support Client ID Metadata Documents or Dynamic Client Registration. Switch to Pre-registered client in Settings and enter a Client ID.",
  registration_failed:
    "Dynamic Client Registration failed with the upstream authorization server.",
  issuer_mismatch:
    "OAuth authorization response issuer did not match the expected authorization server.",
  state_invalid:
    "OAuth sign-in session expired or did not match this browser. Try connecting again.",
  missing_code:
    "The upstream authorization server did not return an authorization code.",
  token_exchange_failed:
    "Could not exchange the authorization code for an access token. Try connecting again.",
  server_changed:
    "The MCP server authentication settings changed while signing in. Try connecting again.",
  oauth_failed: "OAuth sign-in failed. Try connecting again.",
} as const;

export type GatewayMcpOAuthErrorCode =
  keyof typeof GATEWAY_MCP_OAUTH_ERROR_MESSAGES;

export function getGatewayMcpOAuthErrorMessage(
  code: string | null | undefined,
): string {
  if (!code) return GATEWAY_MCP_OAUTH_ERROR_MESSAGES.oauth_failed;
  if (Object.hasOwn(GATEWAY_MCP_OAUTH_ERROR_MESSAGES, code)) {
    return GATEWAY_MCP_OAUTH_ERROR_MESSAGES[code as GatewayMcpOAuthErrorCode];
  }
  return GATEWAY_MCP_OAUTH_ERROR_MESSAGES.oauth_failed;
}
