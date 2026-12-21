import type * as ModelProvider from "@langfuse/shared/in-app-agent/server/modelProvider";
import type { Role } from "@langfuse/shared";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { haloAutomationRouter } from "@/src/features/in-app-agent/server/automationRouter";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { EventType } from "@ag-ui/core";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { isHaloAutomationSchedulerReady } from "@langfuse/shared/in-app-agent/server/automationReadiness";
import type { Policy } from "@/src/features/rbac/types";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

vi.mock("@/src/features/audit-logs/auditLog", () => ({ auditLog: vi.fn() }));
vi.mock("@langfuse/shared/in-app-agent/server/automationReadiness", () => ({
  isHaloAutomationSchedulerReady: vi.fn().mockResolvedValue(true),
}));
vi.mock(
  "@langfuse/shared/in-app-agent/server/modelProvider",
  async (original) => ({
    ...(await original<typeof ModelProvider>()),
    isInAppAgentInstanceEnabled: () => true,
  }),
);

const projectId = "project-1";

const config = {
  projectId,
  triggers: ["0 9 * * *"],
  timeZone: "UTC",
  name: "Summary",
  instruction: "Summarize project activity",
};

function requestAutomation(
  req: Request,
  email: string | null,
  prisma?: PrismaClient,
  role: Role = "OWNER",
  actions?: Policy["actions"],
) {
  const baseSession =
    email === null
      ? null
      : createSession({
          user: { id: "user-1", email },
          organizations: [
            {
              id: "org-1",
              role: "NONE",
              projects: [{ id: projectId, role }],
            },
          ],
        });
  const session =
    baseSession && actions
      ? {
          ...baseSession,
          policies: [
            [
              {
                id: "test-policy",
                tenantId: OrganizationId("org-1"),
                resources: [ProjectId(projectId)],
                actions,
                effect: "ALLOW" as const,
                roleId: SystemRoleId(role),
              },
            ],
          ],
        }
      : baseSession;

  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: haloAutomationRouter,
    createContext: () => ({
      ...createInnerTRPCContext({
        headers: {},
        session,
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
      "NONE",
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
      "VIEWER",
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
        status: "RUNNING",
        agentRun: {
          status,
          errorCode: null,
          claimedAt: new Date(),
          conversation: { id: runId, projectId, deletedAt: null },
        },
      }),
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

function mutation(path: string, input: object, prisma: PrismaClient) {
  return requestAutomation(
    new Request(`http://localhost/api/trpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: input }),
    }),
    "staff@langfuse.com",
    prisma,
  );
}

it("attributes creation to the caller", async () => {
  const create = vi.fn().mockResolvedValue({
    id: "automation-1",
  });
  const tx = {
    project: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ organization: { aiFeaturesEnabled: true } }),
    },
    haloAutomation: { create },
  };
  const prisma = {
    $transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  expect((await mutation("create", config, prisma)).status).toBe(200);
  expect(create.mock.calls[0][0].data).toMatchObject({
    createdByUserId: "user-1",
    projectId,
  });
  expect(auditLog).toHaveBeenCalledWith(
    {
      session: expect.objectContaining({ projectId, orgId: "org-1" }),
      resourceType: "automation",
      resourceId: "automation-1",
      action: "create",
      after: {
        name: config.name,
        instruction: config.instruction,
        approvedTools: [],
        triggers: [{ cron: "0 9 * * *", timeZone: "UTC" }],
      },
    },
    tx,
  );
});

it("validates approvedTools eligibility and caller scopes on create and save, and snapshots them on runNow", async () => {
  const create = vi.fn().mockResolvedValue({ id: "automation-1" });
  const update = vi.fn();
  const createRun = vi.fn().mockResolvedValue({ id: "run-1" });
  const automation = {
    id: "automation-1",
    projectId,
    createdByUserId: "user-1",
    name: config.name,
    instruction: config.instruction,
    approvedTools: ["createScore"],
    pausedAt: new Date(),
    scheduleCursor: new Date(),
    triggers: [{ type: "SCHEDULE", cron: "0 9 * * *", timeZone: "UTC" }],
  };
  const tx = {
    $queryRaw: vi.fn(),
    project: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ organization: { aiFeaturesEnabled: true } }),
    },
    haloAutomation: {
      create,
      findFirst: vi.fn().mockResolvedValue(automation),
      update,
    },
    haloAutomationRun: {
      findMany: vi.fn().mockResolvedValue([]),
      create: createRun,
    },
    haloAutomationTrigger: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
  };
  const prisma = {
    $transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;

  const post = (
    path: string,
    input: object,
    role: Role,
    actions?: Policy["actions"],
  ) =>
    requestAutomation(
      new Request(`http://localhost/api/trpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      "staff@langfuse.com",
      prisma,
      role,
      actions,
    );

  const limitedActions: Policy["actions"] = [
    "haloAutomations:read",
    "haloAutomations:CUD",
    "scores:save",
    "datasets:CUD",
  ];

  // approval: "always" destructive tools are rejected by schema validation.
  expect(
    (
      await post(
        "create",
        { ...config, approvedTools: ["deleteDatasetItem"] },
        "OWNER",
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await post(
        "save",
        {
          ...config,
          automationId: "automation-1",
          approvedTools: ["updatePromptLabels"],
        },
        "OWNER",
      )
    ).status,
  ).toBe(400);

  // Caller has haloAutomations:CUD, scores:save, datasets:CUD, but lacks models:CUD.
  expect(
    (
      await post(
        "create",
        { ...config, approvedTools: ["createModel"] },
        "MEMBER",
        limitedActions,
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await post(
        "save",
        {
          ...config,
          automationId: "automation-1",
          approvedTools: ["createModel"],
        },
        "MEMBER",
        limitedActions,
      )
    ).status,
  ).toBe(403);
  expect(create).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();

  // Caller holds scores:save and datasets:CUD: create deduplicates, sorts, and audits.
  expect(
    (
      await post(
        "create",
        {
          ...config,
          approvedTools: ["upsertDatasetItem", "createScore", "createScore"],
        },
        "MEMBER",
        limitedActions,
      )
    ).status,
  ).toBe(200);
  expect(create.mock.calls[0][0].data.approvedTools).toEqual([
    "createScore",
    "upsertDatasetItem",
  ]);
  expect(auditLog).toHaveBeenLastCalledWith(
    expect.objectContaining({
      action: "create",
      after: expect.objectContaining({
        approvedTools: ["createScore", "upsertDatasetItem"],
      }),
    }),
    tx,
  );

  // Save persists and audits before/after approvedTools.
  expect(
    (
      await post(
        "save",
        {
          ...config,
          automationId: "automation-1",
          approvedTools: ["upsertDatasetItem"],
        },
        "MEMBER",
        limitedActions,
      )
    ).status,
  ).toBe(200);
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        approvedTools: ["upsertDatasetItem"],
      }),
    }),
  );
  expect(auditLog).toHaveBeenLastCalledWith(
    expect.objectContaining({
      action: "update",
      before: expect.objectContaining({ approvedTools: ["createScore"] }),
      after: expect.objectContaining({
        approvedTools: ["upsertDatasetItem"],
      }),
    }),
    tx,
  );

  // Manual runNow snapshots automation.approvedTools onto the run row.
  expect(
    (
      await post(
        "lifecycle",
        { projectId, automationId: "automation-1", action: "runNow" },
        "MEMBER",
        limitedActions,
      )
    ).status,
  ).toBe(200);
  expect(createRun.mock.calls[0][0].data).toMatchObject({
    approvedTools: ["createScore"],
  });
});

it("blocks creation and manual runs when organization AI is disabled while allowing management", async () => {
  const createAutomation = vi.fn();
  const createRun = vi.fn();
  const update = vi.fn();
  const tx = {
    $queryRaw: vi.fn(),
    project: {
      findUnique: vi.fn().mockResolvedValue({
        organization: { aiFeaturesEnabled: false },
      }),
    },
    haloAutomation: {
      create: createAutomation,
      findFirst: vi.fn().mockResolvedValue({
        id: "automation-1",
        projectId,
        pausedAt: new Date(),
        triggers: [],
      }),
      update,
    },
    haloAutomationRun: { create: createRun },
  };
  const prisma = {
    $transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  const input = { projectId, automationId: "automation-1" };

  expect((await mutation("create", config, prisma)).status).toBe(403);
  expect(
    (await mutation("lifecycle", { ...input, action: "runNow" }, prisma))
      .status,
  ).toBe(403);
  expect(createAutomation).not.toHaveBeenCalled();
  expect(createRun).not.toHaveBeenCalled();
  expect(
    (await mutation("lifecycle", { ...input, action: "resume" }, prisma))
      .status,
  ).toBe(200);
  expect(update).toHaveBeenCalledOnce();
});

it("restricts edits and lifecycle actions to the automation owner", async () => {
  const update = vi.fn();
  const automation = {
    id: "automation-1",
    projectId,
    createdByUserId: "user-1",
    pausedAt: new Date(),
    scheduleCursor: new Date(),
    triggers: [],
  };
  const findFirst = vi.fn(({ where }: { where: { createdByUserId: string } }) =>
    Promise.resolve(
      where.createdByUserId === automation.createdByUserId ? automation : null,
    ),
  );
  const tx = {
    $queryRaw: vi.fn(),
    project: {
      findUnique: vi.fn().mockResolvedValue({
        orgId: "org-1",
        organization: { aiFeaturesEnabled: true },
      }),
    },
    haloAutomation: { findFirst, update },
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
  automation.createdByUserId = "other-user";
  expect((await mutation("save", input, prisma)).status).toBe(404);
  for (const action of ["pause", "resume", "delete", "cancel", "runNow"]) {
    expect(
      (await mutation("lifecycle", { ...input, action }, prisma)).status,
    ).toBe(404);
  }
  expect(update).not.toHaveBeenCalled();
  expect(tx.haloAutomationRun.create).not.toHaveBeenCalled();
  automation.createdByUserId = "user-1";
  expect((await mutation("save", input, prisma)).status).toBe(200);
  expect(
    (await mutation("lifecycle", { ...input, action: "resume" }, prisma))
      .status,
  ).toBe(200);
  expect(
    (await mutation("lifecycle", { ...input, action: "runNow" }, prisma))
      .status,
  ).toBe(200);
  tx.haloAutomationRun.findMany.mockResolvedValueOnce([
    { automationId: automation.id },
  ]);
  expect(
    (await mutation("lifecycle", { ...input, action: "runNow" }, prisma))
      .status,
  ).toBe(409);
  tx.haloAutomationRun.findMany.mockResolvedValueOnce([
    { automationId: "automation-2" },
    { automationId: "automation-3" },
    { automationId: "automation-4" },
  ]);
  expect(
    (await mutation("lifecycle", { ...input, action: "runNow" }, prisma))
      .status,
  ).toBe(429);
  expect(tx.haloAutomationRun.create).toHaveBeenCalledOnce();
  vi.mocked(isHaloAutomationSchedulerReady).mockResolvedValueOnce(false);
  expect(
    (await mutation("lifecycle", { ...input, action: "runNow" }, prisma))
      .status,
  ).toBe(503);
  expect(tx.haloAutomationRun.create.mock.calls[0][0].data).toMatchObject({
    automationId: "automation-1",
    manuallyTriggeredByUserId: "user-1",
    status: "QUEUED",
  });
  expect(findFirst.mock.calls.at(-1)?.[0].where).toEqual({
    id: "automation-1",
    projectId,
    createdByUserId: "user-1",
    deletedAt: null,
  });
  expect(update.mock.calls[0][0].data).not.toHaveProperty("createdByUserId");
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ pausedAt: null }),
    }),
  );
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
