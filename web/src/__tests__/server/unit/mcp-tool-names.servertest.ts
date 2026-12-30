import { describe, expect, it } from "vitest";
import { MCP_TOOLS } from "@/src/features/mcp/server/tools";

// Some model APIs reject tool names over 64 characters, and MCP clients
// prefix each name with the server name. 28 characters leave 36 for that
// prefix.
const TOOL_NAME_BUDGET = 28;

describe("MCP tool names", () => {
  it("keeps every advertised tool name within the client prefix budget", () => {
    const tooLong = MCP_TOOLS.map((tool) => tool.definition.name).filter(
      (name) => name.length > TOOL_NAME_BUDGET,
    );

    expect(tooLong).toEqual([]);
  });
});
