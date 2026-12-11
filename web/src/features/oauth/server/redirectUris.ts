/**
 * The fixed callbacks of hosted MCP clients that self-registered clients may
 * use, matched exactly: a page that reflects or forwards the query string
 * would hand the code to whoever started the flow. vscode.dev/redirect is such
 * a forwarder (it follows `state`), so VS Code uses its loopback callback.
 */
const HOSTED_CALLBACKS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  "https://chatgpt.com/connector_platform_oauth_redirect",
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
 * scheme, which only public (native) applications accept. Plain http elsewhere
 * would send codes over the network unencrypted.
 */
export function isAdminRedirectUri(uri: string): boolean {
  const url = URL.parse(uri);
  if (!url) return false;
  return url.protocol !== "http:" || LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * isRegistrableRedirectUri reports whether a client that registers itself may
 * use a redirect URI: an http loopback callback on any port (RFC 8252 §7.3), a
 * private-use scheme such as `cursor://` (RFC 8252 §7.1), or the callback of a
 * known hosted MCP client.
 */
export function isRegistrableRedirectUri(uri: string): boolean {
  const url = URL.parse(uri);
  if (!url || url.hash || url.username || url.password) return false;
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === "https:") {
    return !url.search && HOSTED_CALLBACKS.has(`${url.origin}${url.pathname}`);
  }
  return (
    DESKTOP_CLIENT_SCHEMES.has(url.protocol) ||
    REVERSE_DNS_SCHEME.test(url.protocol)
  );
}

/**
 * isSameLoopbackCallback reports whether a requested redirect URI is a
 * registered http loopback callback on another port. Authorization servers
 * must allow any port there (RFC 8252 §7.3): native clients pick a free port
 * at runtime, and OAuth-only clients such as MCP clients do not declare
 * `application_type: native`, which oidc-provider needs to allow it.
 */
export function isSameLoopbackCallback(
  registered: string,
  requested: string,
): boolean {
  const allowed = URL.parse(registered);
  const url = URL.parse(requested);
  if (!allowed || !url) return false;
  if (url.hash || url.username || url.password) return false;
  return (
    allowed.protocol === "http:" &&
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    allowed.hostname === url.hostname &&
    allowed.pathname === url.pathname &&
    allowed.search === url.search
  );
}
