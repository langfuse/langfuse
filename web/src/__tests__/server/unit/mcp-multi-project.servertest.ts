import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";
import {
  Client,
  InMemoryTransport,
  ProtocolErrorCode,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineTool } from "@/src/features/mcp/core/define-tool";
import {
  createTaskResult,
  type McpTaskKind,
} from "@/src/features/mcp/core/tasks";
import { createMcpServer } from "@/src/features/mcp/server/mcpServer";
import { handleMcpRequest } from "@/src/features/mcp/server/transport";
import {
  getEnabledTaskKinds,
  getEnabledTool,
} from "@/src/features/mcp/server/tools";
import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import type { ServerContext } from "@/src/features/mcp/types";
import {
  mockAuthContext,
  mockKeyContext,
} from "@/src/__tests__/server/mcp-auth-fixtures";

vi.mock("@/src/features/mcp/server/tools", () => ({
  getEnabledTool: vi.fn(),
  getEnabledTaskKinds: vi.fn(async () => []),
  canCallTool: () => true,
  projectIdArgument: "projectId",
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

describe("MCP tasks across projects", () => {
  const cancel = vi.fn(async () => undefined);
  // Reports the project it was given, so each case shows where a task resolved.
  const probeKind: McpTaskKind = {
    name: "probe",
    action: "prompts:read",
    ttlMs: 60_000,
    pollIntervalMs: 1_000,
    get: async (context, ref) => ({
      status: "completed",
      createdAt: new Date(0),
      lastUpdatedAt: new Date(0),
      result: {
        content: [{ type: "text", text: `${context.projectId}:${ref}` }],
      },
    }),
    cancel,
  };
  const [startDefinition, startHandler] = defineTool({
    name: "startProbe",
    description: "test",
    action: "prompts:read",
    baseSchema: z.object({}).strict(),
    inputSchema: z.object({}).strict(),
    handler: async (_input, context, request) =>
      (await createTaskResult({
        context,
        request,
        kind: probeKind,
        ref: "r1",
      })) ?? "no task",
  });

  const closers: Array<() => Promise<void>> = [];
  // Served the way the API route serves an authenticated request, which is
  // where 2026-07-28 requests and their declared extensions are handled.
  const connect = async (context: ServerContext) => {
    const httpServer = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const nextReq = req as NextApiRequest;
      nextReq.body = raw ? JSON.parse(raw) : undefined;
      await handleMcpRequest(context, nextReq, res as NextApiResponse);
    });
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address() as AddressInfo;
    const tasks = new TasksClientExtension();
    const client = new Client(
      { name: "test", version: "1.0.0" },
      {
        versionNegotiation: { mode: { pin: "2026-07-28" } },
        extensions: [tasks],
      },
    );
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port}/api/public/mcp`),
      ),
    );
    closers.push(async () => {
      await client.close();
      await new Promise((resolve) => httpServer.close(resolve));
    });
    return tasks;
  };
  const start = async (
    tasks: TasksClientExtension,
    args: Record<string, unknown> = {},
  ) => {
    const outcome = await tasks.callTool({
      name: "startProbe",
      arguments: args,
    });
    if (outcome.kind !== "task") throw new Error("expected a task");
    return outcome.task.taskId;
  };
  const resultText = async (tasks: TasksClientExtension, taskId: string) => {
    const task = await tasks.get(taskId);
    return task.status === "completed" ? task.result.content : task.status;
  };
  const unknownTask = { code: ProtocolErrorCode.InvalidParams };

  beforeEach(() => {
    cancel.mockClear();
    vi.mocked(getEnabledTaskKinds).mockResolvedValue([probeKind]);
    vi.mocked(getEnabledTool).mockResolvedValue({
      definition: startDefinition,
      handler: startHandler,
    });
  });

  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
    vi.mocked(getEnabledTaskKinds).mockResolvedValue([]);
  });

  it("resolves a project key's task in the key's project", async () => {
    const tasks = await connect(projectKey);
    const taskId = await start(tasks);

    expect(await resultText(tasks, taskId)).toEqual([
      { type: "text", text: "prj_1:r1" },
    ]);
    await tasks.cancel(taskId);
    expect(cancel).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "prj_1" }),
      "r1",
    );
  });

  it("resolves an org key's task in the project named by its task id", async () => {
    const tasks = await connect(orgKey);
    const taskId = await start(tasks, { projectId: "prj_2" });

    expect(await resultText(tasks, taskId)).toEqual([
      { type: "text", text: "prj_2:r1" },
    ]);
    await tasks.cancel(taskId);
    expect(cancel).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "prj_2" }),
      "r1",
    );
  });

  it("treats a task outside the key's projects as unknown", async () => {
    const orgTasks = await connect(orgKey);
    const otherProjectTaskId = await start(orgTasks, { projectId: "prj_2" });
    const projectTasks = await connect(projectKey);

    // A project key's binding wins over the project in the task id.
    await expect(projectTasks.get(otherProjectTaskId)).rejects.toMatchObject(
      unknownTask,
    );
    await expect(projectTasks.cancel(otherProjectTaskId)).rejects.toMatchObject(
      unknownTask,
    );

    // An org key reads only projects it may act in.
    const foreignTaskId = `probe_${Buffer.from(
      JSON.stringify(["prj_other_org", "r1"]),
    ).toString("base64url")}`;
    await expect(orgTasks.get(foreignTaskId)).rejects.toMatchObject(
      unknownTask,
    );
    await expect(orgTasks.cancel(foreignTaskId)).rejects.toMatchObject(
      unknownTask,
    );
    expect(cancel).not.toHaveBeenCalled();
  });
});
