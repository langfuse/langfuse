import type { Session } from "next-auth";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { haloAutomationRouter } from "@/src/features/in-app-agent/server/automationRouter";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { EventType } from "@ag-ui/core";

vi.mock(
  "@langfuse/shared/in-app-agent/server/modelProvider",
  async (original) => ({
    ...(await original<
      typeof import("@langfuse/shared/in-app-agent/server/modelProvider")
    >()),
    isInAppAgentInstanceEnabled: () => true,
  }),
);

const projectId = "project-1";

function requestAutomation(
  req: Request,
  email: string | null,
  prisma?: PrismaClient,
  scopes: string[] = [],
  automationScopes: string[] = ["automations:read", "automations:CUD"],
) {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: haloAutomationRouter,
    createContext: () => ({
      ...createInnerTRPCContext({
        headers: {},
        session:
          email === null
            ? null
            : ({
                policies: [
                  [
                    {
                      tenantId: "organization/org-1",
                      resources: [`project/${projectId}`],
                      actions: [...automationScopes, ...scopes],
                      effect: "ALLOW",
                      roleId: "role/test",
                    },
                  ],
                ],
                user: {
                  id: "user-1",
                  email,
                  featureFlags: {},
                  organizations: [
                    { id: "org-1", projects: [{ id: projectId }] },
                  ],
                },
              } as unknown as Session),
      }),
      ...(prisma ? { prisma } : {}),
    }),
  });
}

it("returns 403 for an automation request from a project member outside the internal rollout", async () => {
  const input = JSON.stringify({
    json: { projectId, cron: "0 9 * * *", timeZone: "UTC" },
  });
  const response = await requestAutomation(
    new Request(
      `http://localhost/api/trpc/preview?${new URLSearchParams({ input })}`,
    ),
    "member@example.com",
  );

  expect(response.status).toBe(403);
});

it("requires automation permissions on every endpoint", async () => {
  const reads = [
    ["capabilities", { projectId }],
    ["preview", { projectId, cron: "0 9 * * *", timeZone: "UTC" }],
    ["list", { projectId }],
    ["detail", { projectId, automationId: "automation-1" }],
    ["history", { projectId, automationId: "automation-1" }],
    ["transcript", { projectId, automationId: "automation-1", runId: "run-1" }],
  ] as const;
  const writes = [
    ["create", config],
    ["save", { ...config, automationId: "automation-1" }],
    ...(["pause", "resume", "delete", "cancel", "runNow"] as const).map(
      (action) =>
        [
          "lifecycle",
          { projectId, automationId: "automation-1", action },
        ] as const,
    ),
  ] as const;
  for (const [path, input] of reads) {
    const url = `http://localhost/api/trpc/${path}?${new URLSearchParams({ input: JSON.stringify({ json: input }) })}`;
    const response = await requestAutomation(
      new Request(url),
      "staff@langfuse.com",
      undefined,
      [],
      [],
    );
    expect(response.status, path).toBe(403);
  }
  for (const [path, input] of writes) {
    const response = await requestAutomation(
      new Request(`http://localhost/api/trpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      "staff@langfuse.com",
      undefined,
      [],
      ["automations:read"],
    );
    expect(response.status, `${path} ${JSON.stringify(input)}`).toBe(403);
  }
});

it("returns 401 for unauthenticated requests", async () => {
  const input = JSON.stringify({ json: { projectId } });
  const response = await requestAutomation(
    new Request(
      `http://localhost/api/trpc/list?${new URLSearchParams({ input })}`,
    ),
    null,
  );
  expect(response.status).toBe(401);
});

it("returns the final transcript together with a signal to stop polling", async () => {
  const runId = "run-1";
  let status = "RUNNING";
  let assistantOutput = "";
  const prisma = {
    haloAutomationRun: {
      findFirst: async () => ({
        conversationId: runId,
        status: "RUNNING",
        capabilities: [],
        agentRun: { status, errorCode: null },
      }),
    },
    inAppAgentConversation: {
      findFirst: async () => ({ id: runId }),
    },
    inAppAgentEvent: {
      findMany: async () =>
        assistantOutput
          ? [
              {
                runId,
                createdAt: new Date(),
                sequenceNumber: 1,
                event: {
                  type: EventType.TEXT_MESSAGE_CHUNK,
                  messageId: "response",
                  role: "assistant",
                  delta: assistantOutput,
                },
              },
            ]
          : [],
    },
  } as unknown as PrismaClient;
  const input = JSON.stringify({
    json: { projectId, automationId: "automation-1", runId },
  });
  const url = `http://localhost/api/trpc/transcript?${new URLSearchParams({ input })}`;
  const readTranscript = async () => {
    const response = await requestAutomation(
      new Request(url),
      "staff@langfuse.com",
      prisma,
    );
    expect(response.status).toBe(200);
    return (await response.json()).result.data.json;
  };

  expect(await readTranscript()).toEqual({ messages: [], isRunning: true });
  assistantOutput = "Automation finished.";
  status = "SUCCEEDED";
  expect(await readTranscript()).toEqual({
    isRunning: false,
    messages: [
      { id: "response", role: "assistant", content: assistantOutput, runId },
    ],
  });
});

it("returns 400 when an automation requests a capability that requires tool approval", async () => {
  const response = await requestAutomation(
    new Request("http://localhost/api/trpc/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        json: {
          projectId,
          triggers: ["0 9 * * *"],
          timeZone: "UTC",
          name: "Project activity summary",
          instruction: "Summarize project activity",
          maxDurationSeconds: 60,
          capabilities: ["datasets:CUD"],
        },
      }),
    }),
    "staff@langfuse.com",
  );

  expect(response.status).toBe(400);
});

const config = {
  projectId,
  triggers: ["0 9 * * *"],
  timeZone: "UTC",
  name: "Summary",
  instruction: "Summarize project activity",
};

function mutation(
  path: string,
  input: object,
  prisma: PrismaClient,
  scopes: string[] = [],
) {
  return requestAutomation(
    new Request(`http://localhost/api/trpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: input }),
    }),
    "staff@langfuse.com",
    prisma,
    scopes,
  );
}

it("rejects capability grants that the caller does not hold on create and edit", async () => {
  const create = vi.fn();
  const updateMany = vi.fn();
  const tx = {
    $queryRaw: vi.fn(),
    haloAutomation: {
      findFirst: vi.fn().mockResolvedValue({
        creatorId: "other-user",
        capabilities: ["datasets:read"],
        pausedAt: new Date(),
      }),
      updateMany,
    },
  };
  const prisma = {
    haloAutomation: { create },
    $transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;

  expect(
    (
      await mutation(
        "create",
        { ...config, capabilities: ["datasets:read"] },
        prisma,
      )
    ).status,
  ).toBe(403);
  for (const capabilities of [undefined, ["datasets:read"]]) {
    expect(
      (
        await mutation(
          "save",
          { ...config, automationId: "automation-1", capabilities },
          prisma,
        )
      ).status,
    ).toBe(403);
  }
  expect(create).not.toHaveBeenCalled();
  expect(updateMany).not.toHaveBeenCalled();
});

it("attributes creation to the caller and stores only their granted capabilities", async () => {
  const create = vi.fn().mockResolvedValue({ id: "automation-1" });
  const prisma = { haloAutomation: { create } } as unknown as PrismaClient;
  expect(
    (
      await mutation(
        "create",
        { ...config, capabilities: ["datasets:read", "datasets:read"] },
        prisma,
        ["datasets:read"],
      )
    ).status,
  ).toBe(200);
  expect(create.mock.calls[0][0].data).toMatchObject({
    creatorId: "user-1",
    projectId,
    capabilities: ["datasets:read"],
  });
});

it("allows a project member to edit and resume another member's automation", async () => {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const update = vi.fn();
  const findFirst = vi.fn().mockResolvedValue({
    id: "automation-1",
    projectId,
    creatorId: "other-user",
    capabilities: ["datasets:read"],
    pausedAt: new Date(),
    updatedAt: new Date(),
    triggers: [],
  });
  const tx = {
    $queryRaw: vi.fn(),
    haloAutomation: { findFirst, updateMany, update },
    haloAutomationRun: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: "run-1" }),
    },
    haloAutomationTrigger: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
  };
  const prisma = {
    $transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  const input = { ...config, automationId: "automation-1" };
  expect(
    (await mutation("save", input, prisma, ["datasets:read"])).status,
  ).toBe(200);
  expect(
    (await mutation("lifecycle", { ...input, action: "resume" }, prisma))
      .status,
  ).toBe(200);
  expect(
    (await mutation("lifecycle", { ...input, action: "runNow" }, prisma))
      .status,
  ).toBe(403);
  expect(
    (
      await mutation("lifecycle", { ...input, action: "runNow" }, prisma, [
        "datasets:read",
      ])
    ).status,
  ).toBe(200);
  expect(tx.haloAutomationRun.create.mock.calls[0][0].data).toMatchObject({
    automationId: "automation-1",
    triggeredByUserId: "user-1",
    capabilities: ["datasets:read"],
  });
  expect(findFirst.mock.calls[0][0].where).toEqual({
    id: "automation-1",
    projectId,
    deletedAt: null,
  });
  expect(updateMany.mock.calls[0][0].data).not.toHaveProperty("creatorId");
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ pausedAt: null }),
    }),
  );
});

it("requires the caller to hold the run's capabilities to read its transcript", async () => {
  const conversationFind = vi.fn().mockResolvedValue({ id: "conversation-1" });
  const eventsFind = vi.fn().mockResolvedValue([]);
  const prisma = {
    haloAutomationRun: {
      findFirst: vi.fn().mockResolvedValue({
        conversationId: "conversation-1",
        status: "SUCCEEDED",
        capabilities: ["datasets:read"],
        agentRun: null,
      }),
    },
    inAppAgentConversation: { findFirst: conversationFind },
    inAppAgentEvent: { findMany: eventsFind },
  } as unknown as PrismaClient;
  const input = JSON.stringify({
    json: { projectId, automationId: "automation-1", runId: "run-1" },
  });
  const url = `http://localhost/api/trpc/transcript?${new URLSearchParams({ input })}`;
  expect(
    (await requestAutomation(new Request(url), "staff@langfuse.com", prisma))
      .status,
  ).toBe(403);
  expect(conversationFind).not.toHaveBeenCalled();
  expect(eventsFind).not.toHaveBeenCalled();
  expect(
    (
      await requestAutomation(new Request(url), "staff@langfuse.com", prisma, [
        "datasets:read",
      ])
    ).status,
  ).toBe(200);
});

it("rejects requests for a project outside the caller's membership", async () => {
  const findFirst = vi.fn();
  const prisma = { haloAutomation: { findFirst } } as unknown as PrismaClient;
  const input = JSON.stringify({
    json: { projectId: "other-project", automationId: "automation-1" },
  });
  const response = await requestAutomation(
    new Request(
      `http://localhost/api/trpc/detail?${new URLSearchParams({ input })}`,
    ),
    "staff@langfuse.com",
    prisma,
  );
  expect(response.status).toBe(403);
  expect(findFirst).not.toHaveBeenCalled();
});
