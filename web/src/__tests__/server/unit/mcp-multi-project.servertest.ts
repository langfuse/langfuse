import {
  Client,
  InMemoryTransport,
  ProtocolErrorCode,
} from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineTool } from "@/src/features/mcp/core/define-tool";
import { createMcpServer } from "@/src/features/mcp/server/mcpServer";
import { getEnabledTool } from "@/src/features/mcp/server/tools";
import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import type { ServerContext } from "@/src/features/mcp/types";
import {
  mockAuthContext,
  mockKeyContext,
} from "@/src/__tests__/server/mcp-auth-fixtures";

vi.mock("@/src/features/mcp/server/tools", () => ({
  getEnabledTool: vi.fn(),
  canCallTool: () => true,
  projectIdArgument: "projectId",
  skipsAuthz: (tool: { definition: { action: string } }) =>
    tool.definition.action === "__dangerouslySkipAuthz",
}));

const schema = z.object({ name: z.string() }).strict();
const [definition, handler] = defineTool({
  name: "whereAmI",
  description: "test",
  action: "prompts:read",
  baseSchema: schema,
  inputSchema: schema,
  handler: async (input, context) => `${context.projectId}:${input.name}`,
});

const [skipAuthzDefinition, skipAuthzHandler] = defineTool({
  name: "whoAmI",
  description: "test",
  action: __dangerouslySkipAuthz,
  baseSchema: z.object({}).strict(),
  inputSchema: z.object({}).strict(),
  handler: async (_input, context) => `${context.orgId}:${context.projectId}`,
});

const projectKey = mockKeyContext(
  mockAuthContext({
    orgId: "org_1",
    projectId: "prj_1",
    actions: ["prompts:read"],
    organizations: [{ orgId: "org_1", projectIds: ["prj_1", "prj_2"] }],
  }),
);

const orgKey = mockKeyContext(
  mockAuthContext({
    orgId: "org_1",
    actions: ["prompts:read"],
    organizations: [{ orgId: "org_1", projectIds: ["prj_1", "prj_2"] }],
  }),
);

describe("MCP tools across projects", () => {
  let client: Client;
  let close: () => Promise<void>;

  const connect = async (context: ServerContext) => {
    const server = await createMcpServer(context);
    client = new Client({ name: "test", version: "1.0.0" });
    const [serverTransport, clientTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    close = async () => {
      await client.close();
      await server.close();
    };
  };

  const call = async (args: Record<string, unknown>) => {
    const result = await client.callTool({ name: "whereAmI", arguments: args });
    return result.content;
  };

  beforeEach(() => {
    vi.mocked(getEnabledTool).mockResolvedValue({ definition, handler });
  });

  afterEach(async () => {
    await close();
  });

  it("runs a project key's call in its own project", async () => {
    await connect(projectKey);
    expect(await call({ name: "a" })).toEqual([
      { type: "text", text: "prj_1:a" },
    ]);
  });

  it("strips projectId before the tool's strict schema validates its input", async () => {
    await connect(orgKey);
    expect(await call({ name: "a", projectId: "prj_1" })).toEqual([
      { type: "text", text: "prj_1:a" },
    ]);
    expect(await call({ name: "b", projectId: "prj_2" })).toEqual([
      { type: "text", text: "prj_2:b" },
    ]);
  });

  it("runs a tool that skips authz without a project", async () => {
    vi.mocked(getEnabledTool).mockResolvedValue({
      definition: skipAuthzDefinition,
      handler: skipAuthzHandler,
    });
    await connect(orgKey);
    const result = await client.callTool({ name: "whoAmI", arguments: {} });
    expect(result.content).toEqual([{ type: "text", text: "org_1:undefined" }]);
  });

  it("reports a call without a project as a formatted protocol error", async () => {
    await connect(orgKey);
    await expect(call({ name: "a" })).rejects.toMatchObject({
      code: ProtocolErrorCode.InvalidRequest,
      message: expect.stringContaining("Pass `projectId`"),
    });
  });

  it("reports a denied project as a formatted protocol error", async () => {
    await connect(orgKey);
    await expect(
      call({ name: "a", projectId: "prj_other_org" }),
    ).rejects.toMatchObject({
      code: ProtocolErrorCode.InvalidRequest,
      message: expect.stringContaining(
        "Project not found or this API key has no access to it.",
      ),
    });
  });
});
