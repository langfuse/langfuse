export const GATEWAY_MCP_SERVER_NAME_MAX_LENGTH = 32;

export const GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION = 100;

export const GATEWAY_MCP_USER_CREDENTIAL_REVOKE_BATCH_SIZE = 100;

export const GATEWAY_MCP_SERVER_TYPES = ["REMOTE", "VIRTUAL"] as const;

export const GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH = 8_000;

export const GATEWAY_MCP_VIRTUAL_MAX_SOURCES = 10;

export const GATEWAY_MCP_VIRTUAL_MAX_TOOLS_PER_SOURCE = 200;

export const GATEWAY_MCP_VIRTUAL_TOOL_NAME_MAX_LENGTH = 256;

export const GATEWAY_MCP_VIRTUAL_MAX_SERIALIZED_SOURCES_BYTES = 128 * 1024;

export const GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR = "__";

export const GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD = 5;

export const GATEWAY_MCP_CAPABILITIES = [
  "TOOLS",
  "PROMPTS",
  "RESOURCES",
] as const;

export const GATEWAY_MCP_AUTH_TYPES = [
  "NONE",
  "API_KEY_SHARED",
  "API_KEY_USER",
  "OAUTH_USER",
  "OAUTH_CLIENT_CREDENTIALS",
] as const;

export const GATEWAY_MCP_OAUTH_REGISTRATION_MODES = [
  "automatic",
  "static",
] as const;

export const GATEWAY_MCP_OAUTH_RESOLVED_REGISTRATION_TYPES = [
  "static",
  "cimd",
  "dcr",
] as const;

export const GATEWAY_MCP_OAUTH_TOKEN_AUTH_METHODS = [
  "none",
  "client_secret_basic",
  "client_secret_post",
] as const;

export const GATEWAY_MCP_OAUTH_AUTHORIZE_PATH =
  "/api/ai-gateway/mcp/oauth/authorize";

export const GATEWAY_MCP_OAUTH_CALLBACK_PATH =
  "/api/ai-gateway/mcp/oauth/callback";

export const GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH =
  "/api/ai-gateway/mcp/oauth/client-metadata.json";

export const GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME = "Authorization";

export const GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX = "Bearer";

export const GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH = 128;

export const GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH = 64;

export const GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH = 4096;

export const GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH = 512;

export const GATEWAY_MCP_OAUTH_CLIENT_SECRET_MAX_LENGTH = 4096;

export const GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH = 2048;

export const GATEWAY_MCP_SERVER_NAME_ERRORS = {
  duplicate:
    "An MCP server with this name already exists. Names that differ only in upper and lower case count as the same.",
  required: "Enter an MCP server name.",
  tooLong: `MCP server names can be at most ${GATEWAY_MCP_SERVER_NAME_MAX_LENGTH} characters.`,
  invalidCharacters:
    "Use only letters, numbers, hyphens, and underscores, starting with a letter or number.",
  reservedSeparator: "MCP server names cannot contain double underscores (__).",
  trailingUnderscore: "MCP server names cannot end with an underscore (_).",
} as const;
