import {
  GATEWAY_MCP_SERVER_NAME_ERRORS,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";

/** Keeps `<name>` safe in URLs and future `<name>__<tool>` virtual MCP names. */
const MCP_SERVER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Returns the format rule a trimmed MCP server name breaks, or `null`. */
export function getGatewayMcpServerNameError(name: string) {
  if (!name) return GATEWAY_MCP_SERVER_NAME_ERRORS.required;
  if (name.length > GATEWAY_MCP_SERVER_NAME_MAX_LENGTH) {
    return GATEWAY_MCP_SERVER_NAME_ERRORS.tooLong;
  }
  if (!MCP_SERVER_NAME_PATTERN.test(name)) {
    return GATEWAY_MCP_SERVER_NAME_ERRORS.invalidCharacters;
  }
  if (name.includes("__")) {
    return GATEWAY_MCP_SERVER_NAME_ERRORS.reservedSeparator;
  }
  if (name.endsWith("_")) {
    return GATEWAY_MCP_SERVER_NAME_ERRORS.trailingUnderscore;
  }
  return null;
}
