import { env } from "@/src/env.mjs";
import { getProductBaseUrl } from "@langfuse/shared/src/server";

/**
 * Where the drawer loads MCP App views: a static proxy page
 * (`/api/in-app-agent/mcp-app-sandbox`) that takes the view's HTML from the
 * drawer over `postMessage` and writes it into its own document, so the view
 * keeps a real URL.
 *
 * With `LANGFUSE_IN_APP_AGENT_MCP_APPS_SANDBOX_ORIGIN` the page is served on
 * that origin by this same process (`src/proxy.ts` routes it): another host,
 * so the browser sends it none of Langfuse's cookies and the view cannot
 * reach the drawer, yet it keeps an origin of its own (storage, dev assets).
 * Without it, the page is served on the app origin and the iframe runs it in
 * an opaque sandbox instead.
 */

const MCP_APP_SANDBOX_PATH = "/api/in-app-agent/mcp-app-sandbox";

type McpAppSandbox = {
  /** The proxy page the iframe loads. */
  url: string;
  /** The page's origin; null when it runs opaque on the app origin. */
  origin: string | null;
};

function getMcpAppSandboxOrigin(): URL | null {
  const configured = env.LANGFUSE_IN_APP_AGENT_MCP_APPS_SANDBOX_ORIGIN;
  if (!configured) {
    return null;
  }
  const sandbox = new URL(configured);
  // Cookies ignore ports, so only another host isolates the view.
  return sandbox.hostname === getProductBaseUrl().hostname ? null : sandbox;
}

export function getMcpAppSandbox(): McpAppSandbox {
  const path = `${env.NEXT_PUBLIC_BASE_PATH ?? ""}${MCP_APP_SANDBOX_PATH}`;
  const sandbox = getMcpAppSandboxOrigin();
  return sandbox
    ? { url: new URL(path, sandbox).toString(), origin: sandbox.origin }
    : { url: path, origin: null };
}
