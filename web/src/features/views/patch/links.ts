/** A patch link is one view-local path, with optional `{name}` placeholders. */
export function isInternalTemplate(href: string) {
  if (!href.startsWith("/") || href.startsWith("//")) return false;
  if (href.includes("..") || href.includes("://") || href.includes("\\")) {
    return false;
  }
  if (href === "/") return true;
  return /^\/(\{[A-Za-z]+\}|[^/{}]+)$/.test(href);
}

export function resolveInternalHref(
  template: string,
  vars: Record<string, string>,
): string | null {
  if (!isInternalTemplate(template)) return null;
  const href = template.replace(/\{([A-Za-z]+)\}/g, (_match, name: string) =>
    encodeURIComponent(vars[name] ?? ""),
  );
  if (!isInternalTemplate(href) && href !== "/") return null;
  if (href.includes("%2F") || href.includes("%5C")) return null;
  return href;
}
