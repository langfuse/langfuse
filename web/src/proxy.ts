import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/src/env.mjs";

/**
 * Host routing for the MCP App sandbox origin
 * (`LANGFUSE_IN_APP_AGENT_MCP_APPS_SANDBOX_ORIGIN`, see
 * `src/features/in-app-agent/server/mcpAppSandbox.ts`). On that host the app
 * serves only the sandbox proxy page and static assets, without cookies;
 * everything else is 404. Other hosts pass through untouched.
 */

const sandboxHost = (() => {
  const origin = env.LANGFUSE_IN_APP_AGENT_MCP_APPS_SANDBOX_ORIGIN;
  return origin ? new URL(origin).host.toLowerCase() : null;
})();

const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";
const SANDBOX_PAGE = `${basePath}/api/in-app-agent/mcp-app-sandbox`;
const STATIC_PREFIX = `${basePath}/_next/static/`;

export function proxy(request: NextRequest) {
  if (
    !sandboxHost ||
    request.headers.get("host")?.toLowerCase() !== sandboxHost
  ) {
    return NextResponse.next();
  }

  const { pathname } = request.nextUrl;
  if (pathname !== SANDBOX_PAGE && !pathname.startsWith(STATIC_PREFIX)) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // Browsers send no Langfuse cookie to this host; drop anything else too.
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  return NextResponse.next({ request: { headers } });
}
