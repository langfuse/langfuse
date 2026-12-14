import { GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";

const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

const RESERVED_MCP_AUTH_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "baggage",
  "connection",
  "content-length",
  "content-type",
  "host",
  "keep-alive",
  "mcp-method",
  "mcp-name",
  "mcp-protocol-version",
  "mcp-session-id",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te", // codespell:ignore
  "traceparent",
  "tracestate",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const RESERVED_MCP_AUTH_HEADER_PREFIXES = ["proxy-", "mcp-param-", "langfuse-"];

export function getGatewayMcpAuthHeaderNameError(rawName: string) {
  const name = rawName.trim();
  if (!name) return "Enter a header name.";
  if (name.length > GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH) {
    return `Header name can be at most ${GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH} characters.`;
  }
  if (!HTTP_HEADER_NAME_PATTERN.test(name)) {
    return "Enter a valid HTTP header name (for example, Authorization or X-API-Key).";
  }
  const lower = name.toLowerCase();
  if (
    RESERVED_MCP_AUTH_HEADERS.has(lower) ||
    RESERVED_MCP_AUTH_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))
  ) {
    return `Header "${name}" is reserved by the gateway and cannot be used for authentication.`;
  }
  return null;
}
