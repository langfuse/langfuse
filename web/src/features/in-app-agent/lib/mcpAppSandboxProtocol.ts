/**
 * Messages between the drawer and the MCP App sandbox proxy page
 * (`/api/in-app-agent/mcp-app-sandbox`), before the view itself runs.
 */

/** Proxy → drawer: the page listens and can take the view. */
export const MCP_APP_SANDBOX_READY = "langfuse:mcp-app-sandbox:ready";

/** Drawer → proxy: the view's HTML and the policy it runs under. */
export const MCP_APP_SANDBOX_RENDER = "langfuse:mcp-app-sandbox:render";

export type McpAppSandboxRenderMessage = {
  type: typeof MCP_APP_SANDBOX_RENDER;
  html: string;
  csp: string;
};
