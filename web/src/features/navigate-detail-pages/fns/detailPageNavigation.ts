export type DetailPageNavigation = {
  href: string;
  /**
   * Same-page query changes (the next peeked observation) skip the pages
   * router's `/_next/data` fetch. A row click already does this. A full
   * transition holds the new id until that round trip finishes, so the
   * observation query cannot start.
   */
  shallow: boolean;
  /** A new detail page scrolls to the top. A peek change must not. */
  scroll: boolean;
};

function pathnameOf(path: string): string | undefined {
  try {
    const pathname = new URL(path, "http://langfuse.local").pathname;
    return pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  } catch {
    return undefined;
  }
}

/**
 * J/K and the arrow buttons share one href. Compare pathnames, not query
 * strings: the next observation only changes `peek` and its trace params.
 */
export function detailPageNavigation(
  currentAsPath: string,
  href: string,
): DetailPageNavigation {
  const currentPath = pathnameOf(currentAsPath);
  const nextPath = pathnameOf(href);
  const samePage =
    currentPath !== undefined &&
    nextPath !== undefined &&
    currentPath === nextPath;

  return {
    href,
    shallow: samePage,
    scroll: !samePage,
  };
}
