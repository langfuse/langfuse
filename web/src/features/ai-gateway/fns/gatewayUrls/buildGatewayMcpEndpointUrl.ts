/** Builds the gateway Streamable HTTP MCP endpoint (`{origin}/mcp/{name}`) from a gateway base URL. */
export function buildGatewayMcpEndpointUrl(
  gatewayBaseUrl: string,
  serverName: string,
) {
  const origin = new URL(gatewayBaseUrl).origin;
  const trimmedName = serverName.trim();
  const segment = trimmedName
    ? encodeURIComponent(trimmedName)
    : "<server-name>";
  return `${origin}/mcp/${segment}`;
}
