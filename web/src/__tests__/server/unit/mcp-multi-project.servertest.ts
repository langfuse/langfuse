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
import { BatchActionStatus } from "@langfuse/shared";
import type { ProjectAction } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { createTaskResult } from "@/src/features/mcp/core/tasks";
import { batchEvaluationTaskKind } from "@/src/features/mcp/server/evals/batchEvaluationTasks";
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
  // The batch evaluation task kind as runBatchEvaluation uses it; only its
  // record read is stubbed, and it finds the batch action only in prj_2.
  const batchActionId = "ba_1";
  const findBatchAction = vi
    .spyOn(prisma.batchAction, "findFirst")
    .mockImplementation((async (args: {
      where: { id: string; projectId: string };
    }) =>
      args.where.id === batchActionId && args.where.projectId === "prj_2"
        ? {
            id: batchActionId,
            status: BatchActionStatus.Completed,
            totalCount: 2,
            processedCount: 2,
            failedCount: 0,
            log: null,
            createdAt: new Date(0),
            updatedAt: new Date(0),
          }
        : null) as unknown as typeof prisma.batchAction.findFirst);

  const [startDefinition, startHandler] = defineTool({
    name: "startBatchEvaluation",
    description: "test",
    action: "evaluationRule:CUD",
    baseSchema: z.object({}).strict(),
    inputSchema: z.object({}).strict(),
    handler: async (_input, context, request) =>
      (await createTaskResult({
        context,
        request,
        kind: batchEvaluationTaskKind,
        ref: batchActionId,
      })) ?? "no task",
  });

  const evalActions: ProjectAction[] = [
    "evaluationRule:read",
    "evaluationRule:CUD",
  ];
  const organizations = [{ orgId: "org_1", projectIds: ["prj_1", "prj_2"] }];
  const projectKeyFor = (projectId: string) =>
    mockKeyContext(
      mockAuthContext({
        orgId: "org_1",
        projectId,
        actions: evalActions,
        organizations,
      }),
    );
  const evalsOrgKey = mockKeyContext(
    mockAuthContext({ orgId: "org_1", actions: evalActions, organizations }),
  );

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
      name: "startBatchEvaluation",
      arguments: args,
    });
    if (outcome.kind !== "task") throw new Error("expected a task");
    return outcome.task.taskId;
  };
  const taskIdIn = (projectId: string) =>
    `batcheval_${Buffer.from(JSON.stringify([projectId, batchActionId])).toString("base64url")}`;
  const unknownTask = {
    code: ProtocolErrorCode.InvalidParams,
    message: expect.stringContaining("not found"),
  };
  const cannotStop = {
    message: expect.stringContaining("A batch evaluation cannot be stopped."),
  };

  beforeEach(() => {
    findBatchAction.mockClear();
    vi.mocked(getEnabledTaskKinds).mockResolvedValue([batchEvaluationTaskKind]);
    vi.mocked(getEnabledTool).mockResolvedValue({
      definition: startDefinition,
      handler: startHandler,
    });
  });

  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
    vi.mocked(getEnabledTaskKinds).mockResolvedValue([]);
  });

  it("reads a project key's task in the key's project", async () => {
    const tasks = await connect(projectKeyFor("prj_2"));
    const taskId = await start(tasks);

    expect(await tasks.get(taskId)).toMatchObject({
      taskId: taskIdIn("prj_2"),
      status: "completed",
    });
    await expect(tasks.cancel(taskId)).rejects.toMatchObject(cannotStop);
  });

  it("reads an org key's task in the project its task id names", async () => {
    const tasks = await connect(evalsOrgKey);
    const taskId = await start(tasks, { projectId: "prj_2" });

    expect(await tasks.get(taskId)).toMatchObject({
      taskId: taskIdIn("prj_2"),
      status: "completed",
    });
    await expect(tasks.cancel(taskId)).rejects.toMatchObject(cannotStop);
  });

  it("treats a task outside the key's projects as unknown", async () => {
    // A key bound to prj_1 reads no prj_2 task.
    const projectTasks = await connect(projectKeyFor("prj_1"));
    await expect(projectTasks.get(taskIdIn("prj_2"))).rejects.toMatchObject(
      unknownTask,
    );
    await expect(projectTasks.cancel(taskIdIn("prj_2"))).rejects.toMatchObject(
      unknownTask,
    );

    // A key bound to no project reads only projects it may act in.
    const orgTasks = await connect(evalsOrgKey);
    await expect(orgTasks.get(taskIdIn("prj_other_org"))).rejects.toMatchObject(
      unknownTask,
    );
    await expect(
      orgTasks.cancel(taskIdIn("prj_other_org")),
    ).rejects.toMatchObject(unknownTask);
    expect(findBatchAction).not.toHaveBeenCalled();
  });
});
