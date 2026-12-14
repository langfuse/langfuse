import { describe, expect, it } from "vitest";
import { getEnabledTool, MCP_TOOLS } from "@/src/features/mcp/server/tools";
import type { ServerContext } from "@/src/features/mcp/types";
import { mockAuthContext } from "@/src/__tests__/server/mcp-auth-fixtures";

// Some model APIs reject tool names over 64 characters, and MCP clients
// prefix each name with the server name. 28 characters leave 36 for that
// prefix.
const TOOL_NAME_BUDGET = 28;

const context: ServerContext = {
  projectId: "project-1",
  orgId: "org-1",
  apiKeyId: "key-1",
  publicKey: "pk-lf-test",
  plan: "oss",
  rateLimitOverrides: [],
  accessAuditLogEnabled: false,
  auth: mockAuthContext({
    orgId: "org-1",
    projectId: "project-1",
    actions: [],
  }),
};

describe("MCP tool names", () => {
  it("keeps every advertised tool name within the client prefix budget", () => {
    const tooLong = MCP_TOOLS.map((tool) => tool.definition.name).filter(
      (name) => name.length > TOOL_NAME_BUDGET,
    );

    expect(tooLong).toEqual([]);
  });

  it("resolves a legacy tool name to the renamed tool", async () => {
    const tool = await getEnabledTool(
      "detachEvaluatorFromEvaluationRule",
      context,
    );

    expect(tool?.definition.name).toBe("detachEvaluatorFromRule");
  });
});
