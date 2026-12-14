import { GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";

const VISIBLE_ASCII_TOKEN_PATTERN = /^[\x21-\x7E]+$/;

export function getGatewayMcpAuthHeaderPrefixError(rawPrefix: string) {
  const prefix = rawPrefix.trim();
  if (!prefix) return null;
  if (prefix.length > GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH) {
    return `Header prefix can be at most ${GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH} characters.`;
  }
  if (!VISIBLE_ASCII_TOKEN_PATTERN.test(prefix)) {
    return "Header prefix must be a single token with printable ASCII characters (for example, Bearer).";
  }
  return null;
}
