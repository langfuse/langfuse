/**
 * Hosted MCP clients whose fixed HTTPS callbacks anonymous clients may
 * register. Any other HTTPS host would let a stranger register a client that
 * sends codes to a site they control.
 */
const HOSTED_CALLBACK_HOSTS = new Set([
  "claude.ai",
  "claude.com",
  "chatgpt.com",
  "vscode.dev",
  "insiders.vscode.dev",
]);

/** Schemes a browser can run or read locally; never valid as a redirect. */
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

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:$/;

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

function isLoopback(url: URL): boolean {
  return LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * isRegistrableRedirectUri reports whether a dynamically registered client may
 * use this redirect URI: an http(s) loopback callback for native and CLI
 * clients (RFC 8252 §7.3), a private-use scheme such as `cursor://` (RFC 8252
 * §7.1), or the exact HTTPS host of a known hosted client.
 */
export function isRegistrableRedirectUri(uri: string): boolean {
  const url = parse(uri);
  if (!url || url.hash || url.username || url.password) return false;
  if (url.protocol === "http:") return isLoopback(url);
  if (url.protocol === "https:") {
    return isLoopback(url) || HOSTED_CALLBACK_HOSTS.has(url.hostname);
  }
  if (FORBIDDEN_SCHEMES.has(url.protocol)) return false;
  return SCHEME_PATTERN.test(url.protocol);
}

/** describeRedirectTarget names where codes are sent: a web host, a loopback port, or an app scheme. */
export function describeRedirectTarget(uri: string): string {
  const url = parse(uri);
  if (!url) return uri;
  if (url.protocol === "http:" || url.protocol === "https:") return url.host;
  return `${url.protocol}//${url.host}`;
}

/**
 * matchesRegisteredRedirectUri compares a requested redirect URI with a
 * registered one exactly, except that loopback callbacks may use any port, as
 * native clients pick a free port per sign-in (RFC 8252 §7.3).
 */
export function matchesRegisteredRedirectUri(
  requested: string,
  registered: string,
): boolean {
  if (requested === registered) return true;
  const a = parse(requested);
  const b = parse(registered);
  if (!a || !b || !isLoopback(a) || !isLoopback(b)) return false;
  return (
    a.protocol === b.protocol &&
    a.hostname === b.hostname &&
    a.pathname === b.pathname &&
    a.search === b.search &&
    !a.hash &&
    !a.username &&
    !a.password
  );
}
