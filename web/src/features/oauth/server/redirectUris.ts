/**
 * The fixed callbacks of hosted MCP clients that self-registered clients may
 * use, matched exactly: another page on these hosts that reflects or forwards
 * the query string would hand the code to whoever started the flow.
 */
const HOSTED_CALLBACKS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://vscode.dev/redirect",
  "https://insiders.vscode.dev/redirect",
]);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Desktop MCP clients whose schemes are not reverse-DNS. Any other scheme must
 * be reverse-DNS (RFC 8252 §7.1), which keeps out schemes that open the URL in
 * a browser, such as `microsoft-edge:` or `googlechromes:`, and so would send
 * the code to a website.
 */
const DESKTOP_CLIENT_SCHEMES = new Set([
  "cursor:",
  "vscode:",
  "vscode-insiders:",
  "windsurf:",
]);

const REVERSE_DNS_SCHEME = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+:$/;

/**
 * isAdminRedirectUri reports whether an operator may register a redirect URI:
 * any https callback, an http one on loopback only (RFC 9700 §2.1), or an app
 * scheme. Plain http elsewhere would send codes over the network unencrypted.
 */
export function isAdminRedirectUri(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  return true;
}

/**
 * isRegistrableRedirectUri reports whether a client that registers itself may
 * use a redirect URI: an http loopback callback on any port (RFC 8252 §7.3), a
 * private-use scheme such as `cursor://` (RFC 8252 §7.1), or the callback of a
 * known hosted MCP client.
 */
export function isRegistrableRedirectUri(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === "https:") {
    return !url.search && HOSTED_CALLBACKS.has(`${url.origin}${url.pathname}`);
  }
  return (
    DESKTOP_CLIENT_SCHEMES.has(url.protocol) ||
    REVERSE_DNS_SCHEME.test(url.protocol)
  );
}
