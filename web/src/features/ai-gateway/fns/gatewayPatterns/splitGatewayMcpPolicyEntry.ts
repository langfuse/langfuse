/**
 * Splits an MCP access policy entry (without its leading `-`) at the first `:`
 * into a server and a tool glob. Without `:` it only checks the tool name, on any
 * server. Must stay in sync with `ai-gateway/src/mcp/policy.rs`.
 */
export function splitGatewayMcpPolicyEntry(entry: string) {
  const separator = entry.indexOf(":");
  return {
    serverGlob: separator === -1 ? "*" : entry.slice(0, separator),
    toolGlob: entry.slice(separator + 1),
  };
}
