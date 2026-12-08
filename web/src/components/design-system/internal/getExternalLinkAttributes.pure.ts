export function getExternalLinkAttributes(href: string) {
  if (!href.startsWith("https://") && !href.startsWith("http://")) {
    return undefined;
  }

  const { hostname } = new URL(href);
  const isLangfuseDomain =
    hostname === "langfuse.com" || hostname.endsWith(".langfuse.com");

  return {
    target: "_blank",
    rel: isLangfuseDomain ? "noopener" : "noopener noreferrer",
  };
}
