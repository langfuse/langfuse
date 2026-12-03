import type { Session } from "next-auth";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { haloAutomationRouter } from "@/src/features/in-app-agent/server/automationRouter";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { EventType } from "@ag-ui/core";

const projectId = "project-1";

function requestAutomation(req: Request, email: string, prisma?: PrismaClient) {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: haloAutomationRouter,
    createContext: () => ({
      ...createInnerTRPCContext({
        headers: {},
        session: {
          user: {
            id: "user-1",
            email,
            featureFlags: {},
            organizations: [{ id: "org-1", projects: [{ id: projectId }] }],
          },
        } as Session,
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

it("returns the final transcript together with a signal to stop polling", async () => {
  const runId = "run-1";
  let status = "RUNNING";
  let assistantOutput = "";
  const prisma = {
    haloAutomationRun: {
      findFirst: async () => ({ conversationId: runId, status }),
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
