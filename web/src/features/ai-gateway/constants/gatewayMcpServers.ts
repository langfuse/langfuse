export const GATEWAY_MCP_SERVER_NAME_MAX_LENGTH = 32;

export const GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION = 100;

export const GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE = 100;

export const GATEWAY_MCP_CAPABILITIES = [
  "TOOLS",
  "PROMPTS",
  "RESOURCES",
] as const;

export const GATEWAY_MCP_AUTH_TYPES = [
  "NONE",
  "API_KEY_SHARED",
  "API_KEY_USER",
] as const;

export const GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME = "Authorization";

export const GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX = "Bearer";

export const GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH = 128;

export const GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH = 64;

export const GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH = 4096;

export const GATEWAY_MCP_SERVER_NAME_ERRORS = {
  duplicate: "An MCP server with this name already exists.",
  required: "Enter an MCP server name.",
  tooLong: `MCP server names can be at most ${GATEWAY_MCP_SERVER_NAME_MAX_LENGTH} characters.`,
  invalidCharacters:
    "Use only letters, numbers, hyphens, and underscores, starting with a letter or number.",
  reservedSeparator: "MCP server names cannot contain double underscores (__).",
} as const;
