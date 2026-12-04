import type { McpUiResourceCsp } from "@modelcontextprotocol/ext-apps/app-bridge";

/**
 * Origins a resource may declare: http(s) or ws(s) origins, optionally with a
 * leading `*.` subdomain wildcard. Anything else (keywords, paths, quotes)
 * would let a server rewrite the policy, so it is dropped.
 */
const SOURCE_PATTERN = /^(https?|wss?):\/\/(\*\.)?[a-z0-9.-]+(:\d+)?$/i;

const sources = (domains: readonly string[] | undefined) =>
  (domains ?? []).filter((domain) => SOURCE_PATTERN.test(domain)).join(" ");

/**
 * The Content Security Policy an MCP App view runs under, from the
 * resource's `_meta.ui.csp` (spec: an omitted list allows nothing). The
 * sandbox proxy page writes it as a meta tag ahead of the view's markup.
 */
export function buildMcpAppCsp(csp: McpUiResourceCsp | undefined): string {
  const resources = sources(csp?.resourceDomains);
  const connect = sources(csp?.connectDomains);
  const frames = sources(csp?.frameDomains);
  const baseUris = sources(csp?.baseUriDomains);

  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${resources}`,
    `style-src 'unsafe-inline' ${resources}`,
    `img-src data: blob: ${resources}`,
    `font-src data: ${resources}`,
    `media-src data: blob: ${resources}`,
    `connect-src ${connect || "'none'"}`,
    `frame-src ${frames || "'none'"}`,
    `base-uri ${baseUris || "'none'"}`,
    "form-action 'none'",
    "object-src 'none'",
  ]
    .map((directive) => directive.trim())
    .join("; ");
}
