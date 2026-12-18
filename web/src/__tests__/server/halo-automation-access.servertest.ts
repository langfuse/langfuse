import type * as ModelProvider from "@langfuse/shared/in-app-agent/server/modelProvider";
import { randomUUID } from "node:crypto";
import { EventType } from "@ag-ui/core";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { haloAutomationRouter } from "@/src/features/in-app-agent/server/automationRouter";
import { getBackgroundConversationSnapshot } from "@/src/features/in-app-agent/server/backgroundRunService";
import type { Policy } from "@/src/features/rbac/types";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock(
  "@langfuse/shared/in-app-agent/server/modelProvider",
  async (original) => ({
    ...(await original<typeof ModelProvider>()),
    isInAppAgentInstanceEnabled: () => true,
  }),
);

it("enforces project and owner access against persisted automations and transcripts", async () => {
  const first = await createOrgProjectAndApiKey();
  const second = await createOrgProjectAndApiKey();
  const creator = await prisma.user.create({
    data: { email: `halo-${randomUUID()}@langfuse.com` },
  });
  const member = await prisma.user.create({
    data: { email: `halo-${randomUUID()}@langfuse.com` },
  });

  try {
    const automation = await prisma.haloAutomation.create({
      data: {
        projectId: first.projectId,
        createdByUserId: creator.id,
        name: "Shared automation",
        instruction: "Summarize project activity",
        scheduleCursor: new Date(),
        pausedAt: new Date(),
      },
    });
    const conversationId = randomUUID();
    const runId = randomUUID();
    await prisma.inAppAgentConversation.create({
      data: {
        id: conversationId,
        projectId: first.projectId,
        createdByUserId: creator.id,
      },
    });
    await prisma.haloAutomationRun.create({
      data: {
        id: runId,
        automationId: automation.id,
        instruction: automation.instruction,
        status: "SUCCEEDED",
      },
    });
    await prisma.inAppAgentRun.create({
      data: {
        id: runId,
        projectId: first.projectId,
        conversationId,
        status: "SUCCEEDED",
        claimedAt: new Date(),
        finishedAt: new Date(),
      },
    });
    await prisma.haloAutomationRun.update({
      where: { id: runId },
      data: { agentRunId: runId, agentRunProjectId: first.projectId },
    });
    await prisma.inAppAgentEvent.create({
      data: {
        projectId: first.projectId,
        conversationId,
        runId,
        sequenceNumber: 1,
        type: EventType.TEXT_MESSAGE_CHUNK,
        event: {
          type: EventType.TEXT_MESSAGE_CHUNK,
          messageId: "response",
          role: "assistant",
          delta: "Persisted output",
        },
      },
    });

    const baseSession = createSession({
      user: { id: member.id, email: member.email },
      organizations: [
        {
          id: first.orgId,
          role: "NONE",
          projects: [{ id: first.projectId }],
        },
        {
          id: second.orgId,
          role: "NONE",
          projects: [{ id: second.projectId }],
        },
      ],
    });
    const request = (
      path: string,
      input: object,
      actions: Policy["actions"],
      method: "GET" | "POST",
      user = member,
    ) =>
      fetchRequestHandler({
        endpoint: "/api/trpc",
        req: new Request(
          `http://localhost/api/trpc/${path}${method === "GET" ? `?${new URLSearchParams({ input: JSON.stringify({ json: input }) })}` : ""}`,
          method === "POST"
            ? {
                method,
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ json: input }),
              }
            : undefined,
        ),
        router: haloAutomationRouter,
        createContext: () => ({
          ...createInnerTRPCContext({
            headers: {},
            session: {
              ...baseSession,
              user: { ...baseSession.user, id: user.id, email: user.email },
              policies: [
                [
                  {
                    id: "first-test-policy",
                    tenantId: OrganizationId(first.orgId),
                    resources: [ProjectId(first.projectId)],
                    actions,
                    effect: "ALLOW",
                    roleId: SystemRoleId("VIEWER"),
                  },
                  {
                    id: "second-test-policy",
                    tenantId: OrganizationId(second.orgId),
                    resources: [ProjectId(second.projectId)],
                    actions,
                    effect: "ALLOW",
                    roleId: SystemRoleId("VIEWER"),
                  },
                ],
              ],
            },
          }),
          prisma,
        }),
      });
    const input = { projectId: first.projectId, automationId: automation.id };
    const scopes: Policy["actions"] = ["haloAutomations:read", "datasets:read"];
    const list = await request(
      "list",
      { projectId: first.projectId },
      scopes,
      "GET",
    );
    expect(list.status).toBe(200);
    expect((await list.json()).result.data.json).toEqual([
      expect.objectContaining({ id: automation.id, isOwner: false }),
    ]);
    const detail = await request("detail", input, scopes, "GET");
    expect(detail.status).toBe(200);
    expect((await detail.json()).result.data.json).toMatchObject({
      id: automation.id,
      instruction: automation.instruction,
      isOwner: false,
    });
    const ownerDetail = await request("detail", input, scopes, "GET", creator);
    expect((await ownerDetail.json()).result.data.json.isOwner).toBe(true);
    expect((await request("history", input, scopes, "GET")).status).toBe(404);
    const history = await request(
      "history",
      input,
      ["haloAutomations:read"],
      "GET",
      creator,
    );
    expect(history.status).toBe(200);
    expect((await history.json()).result.data.json.runs).toEqual([
      expect.objectContaining({ id: runId, conversationId }),
    ]);
    const transcriptInput = { ...input, runId };
    expect(
      (await request("transcript", transcriptInput, scopes, "GET")).status,
    ).toBe(404);
    await expect(
      getBackgroundConversationSnapshot({
        prisma,
        projectId: first.projectId,
        conversationId,
        userId: member.id,
      }),
    ).rejects.toThrow("Agent conversation not found");
    const transcript = await request(
      "transcript",
      transcriptInput,
      ["haloAutomations:read"],
      "GET",
      creator,
    );
    expect(transcript.status).toBe(200);
    expect((await transcript.json()).result.data.json.messages).toEqual([
      {
        id: "response",
        role: "assistant",
        content: "Persisted output",
        runId,
      },
    ]);
    expect(
      (
        await request(
          "detail",
          { ...input, projectId: second.projectId },
          scopes,
          "GET",
        )
      ).status,
    ).toBe(404);
    const resumeInput = { ...input, action: "resume" };
    expect(
      (await request("lifecycle", resumeInput, scopes, "POST")).status,
    ).toBe(403);
    const writeScopes: Policy["actions"] = [...scopes, "haloAutomations:CUD"];
    for (const action of ["pause", "resume", "delete", "cancel", "runNow"]) {
      expect(
        (await request("lifecycle", { ...input, action }, writeScopes, "POST"))
          .status,
      ).toBe(404);
    }
    const saveInput = {
      ...input,
      name: "Changed",
      instruction: "Changed instruction",
      triggers: ["0 9 * * *"],
      timeZone: "UTC",
    };
    expect((await request("save", saveInput, writeScopes, "POST")).status).toBe(
      404,
    );
    expect(
      (await request("save", saveInput, writeScopes, "POST", creator)).status,
    ).toBe(200);
    expect(
      (await request("lifecycle", resumeInput, writeScopes, "POST", creator))
        .status,
    ).toBe(200);
    expect(
      (
        await prisma.haloAutomation.findUniqueOrThrow({
          where: { id: automation.id },
        })
      ).pausedAt,
    ).toBeNull();
  } finally {
    await prisma.organization.deleteMany({
      where: { id: { in: [first.orgId, second.orgId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [creator.id, member.id] } },
    });
  }
});

it("persists notification destination in detail, exposes run notification status in history, and clears destination on save", async () => {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  const creator = await prisma.user.create({
    data: { email: `halo-notif-${randomUUID()}@langfuse.com` },
  });

  try {
    const automation = await prisma.haloAutomation.create({
      data: {
        projectId,
        createdByUserId: creator.id,
        name: "Notified automation",
        instruction: "Generate weekly summary",
        scheduleCursor: new Date(),
        pausedAt: new Date(),
      },
    });
    await prisma.haloAutomationNotificationDestination.create({
      data: {
        automationId: automation.id,
        type: "SLACK",
        config: {
          channelId: "C12345",
          channelName: "ops-alerts",
          isPrivate: false,
        },
      },
    });
    const runId = randomUUID();
    await prisma.haloAutomationRun.create({
      data: {
        id: runId,
        automationId: automation.id,
        instruction: automation.instruction,
        status: "SUCCEEDED",
      },
    });
    const deliveredAt = new Date("2026-12-17T10:00:00.000Z");
    await prisma.haloAutomationRunNotification.create({
      data: {
        automationRunId: runId,
        title: "Weekly summary",
        text: "Everything looks healthy.",
        reportBlocks: [],
        status: "DELIVERED",
        deliveredAt,
      },
    });

    const baseSession = createSession({
      user: { id: creator.id, email: creator.email },
      organizations: [
        {
          id: orgId,
          role: "NONE",
          projects: [{ id: projectId }],
        },
      ],
    });
    const request = (
      path: string,
      input: object,
      actions: Policy["actions"],
      method: "GET" | "POST",
    ) =>
      fetchRequestHandler({
        endpoint: "/api/trpc",
        req: new Request(
          `http://localhost/api/trpc/${path}${method === "GET" ? `?${new URLSearchParams({ input: JSON.stringify({ json: input }) })}` : ""}`,
          method === "POST"
            ? {
                method,
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ json: input }),
              }
            : undefined,
        ),
        router: haloAutomationRouter,
        createContext: () => ({
          ...createInnerTRPCContext({
            headers: {},
            session: {
              ...baseSession,
              policies: [
                [
                  {
                    id: "notif-test-policy",
                    tenantId: OrganizationId(orgId),
                    resources: [ProjectId(projectId)],
                    actions,
                    effect: "ALLOW",
                    roleId: SystemRoleId("OWNER"),
                  },
                ],
              ],
            },
          }),
          prisma,
        }),
      });

    const scopes: Policy["actions"] = [
      "haloAutomations:read",
      "haloAutomations:CUD",
    ];
    const input = { projectId, automationId: automation.id };

    const detail = await request("detail", input, scopes, "GET");
    expect(detail.status).toBe(200);
    expect((await detail.json()).result.data.json).toMatchObject({
      id: automation.id,
      notificationDestination: {
        type: "SLACK",
        channelId: "C12345",
        channelName: "ops-alerts",
        isPrivate: false,
      },
    });

    const history = await request("history", input, scopes, "GET");
    expect(history.status).toBe(200);
    expect((await history.json()).result.data.json.runs).toEqual([
      expect.objectContaining({
        id: runId,
        notification: {
          status: "DELIVERED",
          title: "Weekly summary",
          deliveredAt: deliveredAt.toISOString(),
        },
      }),
    ]);

    // Saving with a Slack destination when no Slack integration exists fails with 404.
    const invalidSave = await request(
      "save",
      {
        ...input,
        name: "Notified automation",
        instruction: "Generate weekly summary",
        triggers: ["0 9 * * *"],
        timeZone: "UTC",
        notificationDestination: {
          type: "SLACK",
          channelId: "C99999",
          channelName: "other",
          enabled: true,
        },
      },
      scopes,
      "POST",
    );
    expect(invalidSave.status).toBe(404);

    // Clearing the destination removes the persisted row.
    const clearSave = await request(
      "save",
      {
        ...input,
        name: "Notified automation",
        instruction: "Generate weekly summary",
        triggers: ["0 9 * * *"],
        timeZone: "UTC",
        notificationDestination: null,
      },
      scopes,
      "POST",
    );
    expect(clearSave.status).toBe(200);
    expect(
      await prisma.haloAutomationNotificationDestination.count({
        where: { automationId: automation.id },
      }),
    ).toBe(0);
  } finally {
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({ where: { id: creator.id } });
  }
});
