import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  InAppAgentRunErrorCode,
  InAppAgentRunStatus,
} from "@langfuse/shared/in-app-agent";
import { HALO_AUTOMATION_START_WINDOW_MS } from "@langfuse/shared/in-app-agent/server/automationOccurrences";
import { IN_APP_AGENT_HEARTBEAT_STALE_MS } from "@langfuse/shared/in-app-agent/server/tunables";

const mocks = vi.hoisted(() => ({
  recordGauge: vi.fn(),
  runFindMany: vi.fn(),
  runGroupBy: vi.fn(),
  apiKeyCount: vi.fn(),
  reconcileConversationRuns: vi.fn(),
  cleanupRunMcpApiKey: vi.fn(),
  cleanupTerminalRunMcpApiKeys: vi.fn(),
  automationFindMany: vi.fn(),
  reconcileAutomationRuns: vi.fn(),
  transaction: vi.fn(),
  env: {
    LANGFUSE_IN_APP_AGENT_INTEGRITY_RUNNER_INTERVAL_MS: 60_000,
    LANGFUSE_HALO_AUTOMATION_INTEGRITY_RUNNER_ENABLED: "false" as
      | string
      | undefined,
    LANGFUSE_HALO_AUTOMATION_SCHEDULER_ENABLED: "false",
  },
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  recordGauge: mocks.recordGauge,
  redis: {},
}));

vi.mock("@langfuse/shared/src/server/auth/apiKeys", () => ({
  findAndDeleteApiKeys: vi.fn(),
}));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    inAppAgentRun: {
      findMany: mocks.runFindMany,
      groupBy: mocks.runGroupBy,
    },
    apiKey: { count: mocks.apiKeyCount },
    haloAutomationRun: { findMany: mocks.automationFindMany },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@langfuse/shared/in-app-agent/server/automationExecution", () => ({
  reconcileHaloAutomationRuns: mocks.reconcileAutomationRuns,
}));

vi.mock(
  "@langfuse/shared/in-app-agent/server/runLifecycle",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@langfuse/shared/in-app-agent/server/runLifecycle")
    >()),
    reconcileConversationRuns: mocks.reconcileConversationRuns,
    cleanupRunMcpApiKey: mocks.cleanupRunMcpApiKey,
    cleanupTerminalRunMcpApiKeys: mocks.cleanupTerminalRunMcpApiKeys,
  }),
);

vi.mock("../../env", () => ({
  env: mocks.env,
}));

import { InAppAgentIntegrityRunner } from "./index";

function runnerWithStubbedLock() {
  const runner = new InAppAgentIntegrityRunner();
  const extend = vi.fn().mockResolvedValue(true);
  (runner as unknown as { lock: unknown }).lock = {
    withLock: async (operation: () => Promise<unknown>) => operation(),
    extend,
  };
  return { runner, extend };
}

function runningRow(params: {
  id: string;
  heartbeatAt: Date;
  claimedAt?: Date;
}) {
  const claimedAt = params.claimedAt ?? params.heartbeatAt;
  return {
    id: params.id,
    projectId: "project-1",
    conversationId: "conversation-1",
    status: InAppAgentRunStatus.RUNNING,
    createdAt: claimedAt,
    claimedAt,
    heartbeatAt: params.heartbeatAt,
    finishedAt: null,
  };
}

describe("InAppAgentIntegrityRunner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.LANGFUSE_HALO_AUTOMATION_INTEGRITY_RUNNER_ENABLED = "false";
    mocks.runGroupBy.mockResolvedValue([]);
    mocks.runFindMany.mockResolvedValue([]);
    mocks.apiKeyCount.mockResolvedValue(0);
    mocks.reconcileConversationRuns.mockResolvedValue([]);
    mocks.cleanupTerminalRunMcpApiKeys.mockResolvedValue(0);
    mocks.automationFindMany.mockResolvedValue([]);
    mocks.transaction.mockImplementation((fn) => fn({}));
  });

  it("reconciles a stale RUNNING conversation and cleans its MCP keys", async () => {
    const heartbeatAt = new Date(
      Date.now() - IN_APP_AGENT_HEARTBEAT_STALE_MS - 1,
    );
    mocks.runFindMany
      .mockResolvedValueOnce([runningRow({ id: "run-1", heartbeatAt })])
      .mockResolvedValueOnce([]);
    mocks.reconcileConversationRuns.mockResolvedValue([
      { runId: "run-1", errorCode: InAppAgentRunErrorCode.WORKER_LOST },
    ]);

    mocks.runGroupBy.mockResolvedValue([
      { status: InAppAgentRunStatus.RUNNING, _count: { _all: 9 } },
    ]);

    const { runner, extend } = runnerWithStubbedLock();
    await runner.processBatch();

    expect(extend).toHaveBeenCalled();
    expect(mocks.reconcileConversationRuns).toHaveBeenCalledExactlyOnceWith({
      prisma: expect.anything(),
      projectId: "project-1",
      conversationId: "conversation-1",
    });
    expect(mocks.cleanupTerminalRunMcpApiKeys).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        projectId: "project-1",
        conversationId: "conversation-1",
      }),
    );
    expect(mocks.recordGauge).toHaveBeenCalledWith(
      "langfuse.in_app_agent.active_runs",
      9,
      { status: InAppAgentRunStatus.RUNNING },
    );
  });

  it("does not reconcile a healthy RUNNING conversation", async () => {
    mocks.runFindMany
      .mockResolvedValueOnce([
        runningRow({ id: "run-1", heartbeatAt: new Date() }),
      ])
      .mockResolvedValueOnce([]);

    await runnerWithStubbedLock().runner.processBatch();

    expect(mocks.reconcileConversationRuns).not.toHaveBeenCalled();
    expect(mocks.cleanupTerminalRunMcpApiKeys).not.toHaveBeenCalled();
    expect(mocks.automationFindMany).not.toHaveBeenCalled();
  });

  it("cleans up a terminal automation's key after its worker is lost", async () => {
    mocks.env.LANGFUSE_HALO_AUTOMATION_INTEGRITY_RUNNER_ENABLED = "true";
    mocks.runFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "run-1", projectId: "project-1", mcpApiKeyId: "key-1" },
      ])
      .mockResolvedValueOnce([]);

    await runnerWithStubbedLock().runner.processBatch();

    expect(mocks.cleanupRunMcpApiKey).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        projectId: "project-1",
        apiKeyId: "key-1",
      }),
    );
  });

  it("reconciles expired automation runs once per project without a scheduler", async () => {
    mocks.env.LANGFUSE_HALO_AUTOMATION_INTEGRITY_RUNNER_ENABLED = undefined;
    mocks.automationFindMany.mockResolvedValue([
      { automation: { projectId: "project-1" } },
      { automation: { projectId: "project-1" } },
      { automation: { projectId: "project-2" } },
    ]);
    await runnerWithStubbedLock().runner.processBatch();
    expect(mocks.reconcileAutomationRuns).toHaveBeenCalledTimes(2);
    expect(mocks.reconcileAutomationRuns).toHaveBeenCalledWith(
      expect.anything(),
      "project-1",
      expect.any(Date),
    );
  });

  it("selects an expired manual queued run and leaves a fresh one alone", async () => {
    mocks.env.LANGFUSE_HALO_AUTOMATION_INTEGRITY_RUNNER_ENABLED = "true";
    const now = new Date("2026-01-01T00:00:00Z");
    const cutoff = new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS);
    const manualRuns = [
      { createdAt: cutoff, automation: { projectId: "expired-project" } },
      {
        createdAt: new Date(cutoff.getTime() + 1),
        automation: { projectId: "fresh-project" },
      },
    ];

    mocks.automationFindMany.mockImplementationOnce(({ where }) => {
      const manual = where.OR.find(
        (filter: { status: { in?: string[] }; scheduledAt?: unknown }) =>
          filter.status.in?.includes("QUEUED") && filter.scheduledAt === null,
      );
      return manual
        ? manualRuns.filter((run) => run.createdAt <= manual.createdAt.lte)
        : [];
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now);
      await runnerWithStubbedLock().runner.processBatch();
    } finally {
      vi.useRealTimers();
    }

    expect(mocks.reconcileAutomationRuns).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "expired-project",
      now,
    );
    expect(mocks.automationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: expect.arrayContaining([
            {
              status: { in: ["RESERVED", "QUEUED"] },
              scheduledAt: { lte: cutoff },
            },
            {
              status: { in: ["SKIPPED", "CANCELED"] },
              agentRun: { is: { status: "QUEUED", finishedAt: null } },
            },
          ]),
        },
      }),
    );
  });
});
