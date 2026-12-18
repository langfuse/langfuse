import { env } from "@/src/env.mjs";
import { GATEWAY_MCP_OAUTH_AUTHORIZE_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpDetailTab } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";

/**
 * Initiates an interactive MCP OAuth authorization flow via a CSRF-protected
 * same-origin JSON `POST`, then navigates the browser to the returned upstream
 * authorization URL (or safe error redirect path).
 */
export async function startGatewayMcpOAuth(params: {
  organizationId: string;
  serverId: string;
  tab?: Extract<GatewayMcpDetailTab, "connect" | "settings">;
  returnPath?: string;
}): Promise<string> {
  const basePath = (env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
  const response = await fetch(
    `${basePath}${GATEWAY_MCP_OAUTH_AUTHORIZE_PATH}`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        orgId: params.organizationId,
        serverId: params.serverId,
        ...(params.tab ? { tab: params.tab } : {}),
        ...(params.returnPath ? { returnPath: params.returnPath } : {}),
      }),
    },
  );

  const payload = (await response.json().catch(() => null)) as {
    authorizationUrl?: string;
    redirectUrl?: string;
    error?: string;
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error ?? "Could not start OAuth sign-in.");
  }

  const target = payload?.authorizationUrl ?? payload?.redirectUrl;
  if (!target) {
    throw new Error("Could not start OAuth sign-in.");
  }

  return target;
}
