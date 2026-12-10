export const GATEWAY_MCP_SERVER_NAME_MAX_LENGTH = 32;

export const GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION = 100;

export const GATEWAY_MCP_CAPABILITIES = [
  "TOOLS",
  "PROMPTS",
  "RESOURCES",
  "ELICITATION",
] as const;

export const GATEWAY_MCP_AUTH_TYPES = ["NONE"] as const;

export const GATEWAY_MCP_SERVER_NAME_ERRORS = {
  duplicate: "An MCP server with this name already exists.",
  required: "Enter an MCP server name.",
  tooLong: `MCP server names can be at most ${GATEWAY_MCP_SERVER_NAME_MAX_LENGTH} characters.`,
  invalidCharacters:
    "Use only letters, numbers, hyphens, and underscores, starting with a letter or number.",
  reservedSeparator: "MCP server names cannot contain double underscores (__).",
} as const;
