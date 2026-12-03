import { type NextApiRequest, type NextApiResponse } from "next";
import { getProductBaseUrl } from "@langfuse/shared/src/server";
import {
  MCP_APP_SANDBOX_READY,
  MCP_APP_SANDBOX_RENDER,
} from "@/src/features/in-app-agent/lib/mcpAppSandboxProtocol";

/**
 * GET /api/in-app-agent/mcp-app-sandbox
 *
 * The MCP App sandbox proxy page (see `mcpAppSandbox.ts`). Static and
 * unauthenticated: it holds no data. It takes one view from the drawer, from
 * its parent window on the Langfuse origin only, and writes it into its own
 * document, so the view runs at this page's URL rather than `about:srcdoc`.
 *
 * Its response policy only restricts who may frame it. A header policy stays
 * in force after `document.write`, so anything stricter would bind every
 * view; the view's own policy arrives with it and is written as a meta tag
 * ahead of its markup, and browsers enforce both.
 */

/**
 * Runs in the proxy page. Inlined with `toString()`, so it must not
 * reference anything outside itself (types are erased).
 */
function runSandboxProxy(
  parentOrigin: string,
  readyType: string,
  renderType: string,
) {
  const escapeAttribute = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

  const withPolicy = (html: string, csp: string) => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">`;
    if (/<head[^>]*>/i.test(html)) {
      return html.replace(/<head[^>]*>/i, (head) => head + meta);
    }
    if (/<html[^>]*>/i.test(html)) {
      return html.replace(
        /<html[^>]*>/i,
        (tag) => `${tag}<head>${meta}</head>`,
      );
    }
    return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
  };

  let rendered = false;
  window.addEventListener("message", (event) => {
    const data = event.data as
      | { type?: unknown; html?: unknown; csp?: unknown }
      | undefined;
    if (
      rendered ||
      event.source !== window.parent ||
      event.origin !== parentOrigin ||
      data?.type !== renderType ||
      typeof data.html !== "string" ||
      typeof data.csp !== "string"
    ) {
      return;
    }
    rendered = true;
    // Replaces this document in place: same window, same URL. Also drops
    // this listener.
    // `document.write` is the one API that replaces a document in place and
    // runs its scripts as parsed; typed as plain to skip the lib's
    // deprecation tag.
    const writable = document as { write(markup: string): void };
    document.open();
    writable.write(withPolicy(data.html, data.csp));
    document.close();
  });
  window.parent.postMessage({ type: readyType }, parentOrigin);
}

const page = (parentOrigin: string) =>
  `<!doctype html><html><head><meta charset="utf-8"></head><body><script>(${runSandboxProxy})(${[
    parentOrigin,
    MCP_APP_SANDBOX_READY,
    MCP_APP_SANDBOX_RENDER,
  ]
    .map((value) => JSON.stringify(value).replace(/</g, "\\u003c"))
    .join(", ")});</script></body></html>`;

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end();
    return;
  }

  const parentOrigin = getProductBaseUrl().origin;
  // Framed by the drawer on another origin: the global SAMEORIGIN header
  // would block it, and `frame-ancestors` governs instead.
  res.removeHeader("X-Frame-Options");
  res.setHeader("Content-Security-Policy", `frame-ancestors ${parentOrigin}`);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).send(page(parentOrigin));
}
