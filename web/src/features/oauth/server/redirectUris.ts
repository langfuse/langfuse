/**
 * Hosted MCP clients whose fixed HTTPS callbacks self-registered clients may
 * use. Any other HTTPS host would let a stranger register a client that sends
 * authorization codes to a site they control.
 */
const HOSTED_CALLBACK_HOSTS = new Set([
  "claude.ai",
  "claude.com",
  "chatgpt.com",
  "vscode.dev",
  "insiders.vscode.dev",
]);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Schemes a browser runs or reads locally; never valid as a redirect. */
const FORBIDDEN_SCHEMES = new Set([
  "javascript:",
  "data:",
  "file:",
  "vbscript:",
  "about:",
  "blob:",
  "ftp:",
  "ws:",
  "wss:",
]);

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:$/;

/**
 * isRegistrableRedirectUri reports whether a client that registers itself may
 * use a redirect URI: an http loopback callback on any port (RFC 8252 §7.3), a
 * private-use scheme such as `cursor://` (RFC 8252 §7.1), or a callback on a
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
  if (url.protocol === "https:") return HOSTED_CALLBACK_HOSTS.has(url.hostname);
  return (
    !FORBIDDEN_SCHEMES.has(url.protocol) && SCHEME_PATTERN.test(url.protocol)
  );
}
