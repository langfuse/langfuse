export const GATEWAY_MCP_TOOL_PATTERN_HELP = [
  { type: "text", text: "Use " },
  { type: "code", text: "*" },
  { type: "text", text: " as a wildcard, e.g. " },
  { type: "code", text: "github:create_*" },
  { type: "text", text: ". Start with " },
  { type: "code", text: "-" },
  { type: "text", text: " to exclude, e.g. " },
  { type: "code", text: "-*:delete_*" },
  { type: "text", text: ". Without a server, e.g. " },
  { type: "code", text: "search" },
  { type: "text", text: ", only tool names are matched." },
] as const;
