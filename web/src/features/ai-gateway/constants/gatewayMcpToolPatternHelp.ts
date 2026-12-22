export const GATEWAY_MCP_TOOL_PATTERN_HELP = [
  { type: "text", text: "Use " },
  { type: "code", text: "*" },
  { type: "text", text: " as a wildcard, e.g. " },
  { type: "code", text: "github:create_*" },
  { type: "text", text: ". Start with " },
  { type: "code", text: "-" },
  { type: "text", text: " to exclude, e.g. " },
  { type: "code", text: "-*:delete_*" },
  {
    type: "text",
    text: ". Type a plain word to choose whether it matches tool names only, or server names too.",
  },
] as const;
