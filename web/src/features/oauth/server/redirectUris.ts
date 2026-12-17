const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * isCimdRedirectUri reports whether a client known by its metadata document
 * may use a redirect URI: https, or http on loopback, which native clients use
 * on any port (RFC 8252 §7.3). The consent page names the redirect host.
 */
export function isCimdRedirectUri(uri: string): boolean {
  const url = URL.parse(uri);
  if (!url || url.hash || url.username || url.password) return false;
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
  );
}
