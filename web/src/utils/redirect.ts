import { env } from "@/src/env.mjs";

/**
 * Dummy https origin used only so the WHATWG URL parser can resolve the
 * input the same way a browser would. Never returned to callers.
 */
const REDIRECT_ORIGIN = "https://langfuse.invalid";

/**
 * A path segment that is still a Next.js pages-router dynamic param
 * (`[id]`, `[...slug]`, `[[...slug]]`). Passing that string to
 * `router.push`/`replace` throws href-interpolation-failed.
 */
const UNINTERPOLATED_ROUTE_SEGMENT =
  /(?:^|\/)(?:\[(?:\.\.\.)?[A-Za-z_][\w]*\]|\[\[(?:\.\.\.)?[A-Za-z_][\w]*\]\])(?=\/|$)/;

function pathnameHasUninterpolatedRouteParam(pathname: string): boolean {
  return UNINTERPOLATED_ROUTE_SEGMENT.test(pathname);
}

/**
 * Validates and sanitizes a redirect path to prevent open redirect attacks.
 *
 * Security Requirements:
 * - Only allows path-absolute relative paths that start with "/"
 * - Parses with the WHATWG URL constructor and rejects off-origin results
 *   (protocol-relative, backslash-normalized, absolute http(s), other schemes)
 * - Rejects serialized output that starts with "//" after dot-segment resolution
 * - Rejects pathnames that still contain Next.js dynamic segments
 *   (`[param]`, `[[...param]]`) — those are unhydrated route patterns, not URLs
 * - Automatically prepends NEXT_PUBLIC_BASE_PATH if configured
 *
 * Returned paths are URL-serialized: spaces and control characters are
 * percent-encoded, and dot segments are resolved.
 *
 * @param targetPath - The path to validate (typically from query params or user input)
 * @returns A safe redirect path with basePath prepended, or "/" (with basePath) if invalid
 *
 * @example
 * // With NEXT_PUBLIC_BASE_PATH="/my-app"
 * getSafeRedirectPath("/dashboard") // Returns "/my-app/dashboard"
 * getSafeRedirectPath("//evil.com") // Returns "/my-app/" (safe default)
 * getSafeRedirectPath("http://evil.com") // Returns "/my-app/" (safe default)
 *
 * @example
 * // Without NEXT_PUBLIC_BASE_PATH
 * getSafeRedirectPath("/dashboard") // Returns "/dashboard"
 * getSafeRedirectPath("//evil.com") // Returns "/" (safe default)
 */
export function getSafeRedirectPath(
  targetPath: string | undefined | null,
): string {
  const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";
  const safeDefault = basePath ? `${basePath}/` : "/";

  if (typeof targetPath !== "string") {
    return safeDefault;
  }

  const input = targetPath.trim();

  if (!input.startsWith("/")) {
    return safeDefault;
  }

  let url: URL;
  try {
    url = new URL(input, REDIRECT_ORIGIN);
  } catch {
    return safeDefault;
  }

  const path = `${url.pathname}${url.search}${url.hash}`;

  // Origin rejects `/\evil.com` (HTTPS parser resolves it off-site).
  // Leading `//` after serialization rejects `/x/..//evil.com`.
  if (url.origin !== REDIRECT_ORIGIN || path.startsWith("//")) {
    return safeDefault;
  }

  // Pre-hydration asPath on a statically-optimized dynamic route is the raw
  // pattern. router.replace(that) throws instead of navigating.
  if (pathnameHasUninterpolatedRouteParam(url.pathname)) {
    return safeDefault;
  }

  const includesBasePath =
    basePath &&
    (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`));

  return includesBasePath ? path : basePath + path;
}

/**
 * Strips NEXT_PUBLIC_BASE_PATH from a path so it can be used with
 * Next.js' router (which already prepends the basePath automatically).
 */
export function stripBasePath(path: string): string {
  const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";
  if (!basePath) {
    return path || "/";
  }

  if (!path) {
    return "/";
  }

  // Strip ASCII control characters (0x00-0x1F, 0x7F) so a newline or
  // null byte cannot split the basePath prefix from the remainder.
  const cleaned = path.replace(/[\x00-\x1F\x7F]/g, "");

  if (cleaned === basePath) {
    return "/";
  }

  // Require a path-segment boundary so `/my-app` does not strip the
  // prefix of `/my-application`.
  if (
    !cleaned.startsWith(`${basePath}/`) &&
    !cleaned.startsWith(`${basePath}?`) &&
    !cleaned.startsWith(`${basePath}#`)
  ) {
    return cleaned || "/";
  }

  // A remainder starting with "//" or "/\" would be protocol-relative.
  const stripped = cleaned.slice(basePath.length).replace(/^[/\\]+/, "");
  return `/${stripped}`;
}

/**
 * Sign-in URL that returns the visitor to the current page.
 * Omits `targetPath` when the only safe destination is "/".
 */
export function buildSignInRedirectUrl({
  asPath,
  pathname,
}: {
  asPath?: string;
  pathname?: string;
}): string {
  const rawPath = asPath || pathname || "/";
  const pathToStore = stripBasePath(getSafeRedirectPath(rawPath));
  if (pathToStore === "/") return "/auth/sign-in";
  return `/auth/sign-in?targetPath=${encodeURIComponent(pathToStore)}`;
}
