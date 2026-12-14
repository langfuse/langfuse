import { GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";

const PRINTABLE_ASCII_PATTERN = /^[\x20-\x7E]+$/;

export function getGatewayMcpAuthHeaderValueError(rawValue: string) {
  const value = rawValue.trim();
  if (!value) return "Enter an API key.";
  if (value.length > GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH) {
    return `API key can be at most ${GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH} characters.`;
  }
  if (!PRINTABLE_ASCII_PATTERN.test(value)) {
    return "API key must contain only printable ASCII characters with no line breaks.";
  }
  return null;
}
