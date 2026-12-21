import { describe, expect, it, vi } from "vitest";
import { type Prisma } from "../../db";
import { InAppAgentRunStatus } from "../../features/inAppAgent/types";
import {
  authorizeHaloAutomationTools,
  claimHaloAutomationRun,
  finalizeHaloAutomationRun,
  haloAutomationCapacity,
  prepareHaloAutomationRun,
  reconcileHaloAutomationRuns,
  renewHaloAutomationLease,
} from "./automationExecution";
import { HALO_AUTOMATION_START_WINDOW_MS } from "./automationOccurrences";
vi.mock("../../db", () => import("@prisma/client"));

describe("Halo automation authorization", () => {
  it("rechecks the owner's effective access, including group grants, on every authorization", async () => {
    const membership = {
      role: "NONE",
      ProjectMemberships: [],
      groupMemberships: [
        {
          group: {
            roleAssignments: [{ projectId: "project", systemRole: "VIEWER" }],
          },
        },
      ],
    };
    const tx = {
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({
          approvedTools: [],
          automation: {
            approvedTools: [],
            createdByUserId: "owner",
            project: { orgId: "org" },
          },
        }),
      },
      organizationMembership: {
        findFirst: vi.fn().mockResolvedValue(membership),
      },
    } as unknown as Prisma.TransactionClient;

    const allowed = await authorizeHaloAutomationTools(tx, "project", "run");
    expect(allowed).toContain("listDatasets");
    expect(allowed).not.toContain("createTextPrompt");
    membership.groupMemberships = [];
    await expect(
      authorizeHaloAutomationTools(tx, "project", "run"),
    ).rejects.toMatchObject({ httpCode: 403 });
    membership.role = "ADMIN";
    const adminTools = await authorizeHaloAutomationTools(tx, "project", "run");
    expect(adminTools).toContain("listDatasets");
    expect(adminTools).not.toContain("createTextPrompt");
  });

  it("keeps pre-approved ask tools after owner write-scope loss, revokes removed tools, and blocks unapproved or always tools", async () => {
    const runState = {
      approvedTools: ["createScore", "upsertDatasetItem", "deleteDatasetItem"],
      automation: {
        approvedTools: [
          "createScore",
          "upsertDatasetItem",
          "createComment",
          "deleteDatasetItem",
        ],
        createdByUserId: "owner",
        project: { orgId: "org" },
      },
    };
    const membership = {
      role: "VIEWER",
      ProjectMemberships: [],
      groupMemberships: [],
    };
    const tx = {
      haloAutomationRun: {
        findFirst: vi.fn().mockImplementation(async () => runState),
      },
      organizationMembership: {
        findFirst: vi.fn().mockImplementation(async () => membership),
      },
    } as unknown as Prisma.TransactionClient;

    const allowed = await authorizeHaloAutomationTools(tx, "project", "run");
    // Owner is VIEWER (no scores:save or datasets:CUD), yet pre-approved tools stay active.
    expect(allowed.has("createScore")).toBe(true);
    expect(allowed.has("upsertDatasetItem")).toBe(true);
    // Added to automation after run snapshot: must not expand the running snapshot.
    expect(allowed.has("createComment")).toBe(false);
    // Destructive approval: "always" tool is never pre-approvable.
    expect(allowed.has("deleteDatasetItem")).toBe(false);
    // Unapproved mutating tool remains excluded.
    expect(allowed.has("createTextPrompt")).toBe(false);

    // Removing a tool from the automation revokes it immediately for the active run.
    runState.automation.approvedTools = ["createScore"];
    const afterRevocation = await authorizeHaloAutomationTools(
      tx,
      "project",
      "run",
    );
    expect(afterRevocation.has("createScore")).toBe(true);
    expect(afterRevocation.has("upsertDatasetItem")).toBe(false);
  });

  it("denies tools when there is no active run", async () => {
    const tx = {
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(
      authorizeHaloAutomationTools(tx, "project", "run"),
    ).rejects.toMatchObject({ httpCode: 403 });
    expect(tx.haloAutomationRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "run",
          agentRun: {
            is: expect.objectContaining({
              status: "RUNNING",
              finishedAt: null,
              cancelRequestedAt: null,
              heartbeatAt: { gt: expect.any(Date) },
            }),
          },
          automation: expect.objectContaining({
            projectId: "project",
            deletedAt: null,
            project: {
              deletedAt: null,
              organization: { aiFeaturesEnabled: true },
            },
          }),
        }),
      }),
    );
  });
});

describe("finalizeHaloAutomationRun", () => {
  it("updates the occurrence only after winning the agent-run transition", async () => {
    const updateOccurrence = vi.fn();
    const updateTranscript = vi
      .fn()
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    const tx = {
      $queryRaw: vi.fn(),
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({ status: "RUNNING" }),
        updateMany: updateOccurrence,
      },
      inAppAgentRun: { updateMany: updateTranscript },
    } as unknown as Prisma.TransactionClient;
    const finishedAt = new Date("2026-12-02T09:00:00Z");
    const transition = {
      where: { status: "RUNNING" },
      data: { status: "TIMED_OUT", reason: null, finishedAt },
    } as const;

    await finalizeHaloAutomationRun(tx, "project", "run", transition);
    expect(updateOccurrence).not.toHaveBeenCalled();
    await finalizeHaloAutomationRun(tx, "project", "run", transition);
    expect(updateOccurrence).toHaveBeenCalledOnce();
    expect(updateTranscript).toHaveBeenLastCalledWith({
      where: {
        AND: [
          {
            id: "run",
            projectId: "project",
            status: InAppAgentRunStatus.RUNNING,
            finishedAt: null,
          },
          {},
        ],
      },
      data: {
        status: InAppAgentRunStatus.FAILED,
        finishedAt,
        errorCode: "run_timeout",
      },
    });
  });
});

describe("automation execution ownership", () => {
  it("stages a scheduled run once without recording a triggering user", async () => {
    const createRun = vi.fn();
    const update = vi.fn();
    const tx = {
      $queryRaw: vi.fn(),
      haloAutomationRun: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({
            automationId: "automation",
            automation: { name: "Automation" },
            manuallyTriggeredByUserId: null,
          })
          .mockResolvedValueOnce({ agentRunId: "run" }),
        findMany: vi.fn().mockResolvedValue([]),
        update,
      },
      inAppAgentConversation: { create: vi.fn() },
      inAppAgentRun: { create: createRun },
    } as unknown as Prisma.TransactionClient;

    expect(await prepareHaloAutomationRun(tx, "project", "run")).toBe(true);
    expect(await prepareHaloAutomationRun(tx, "project", "run")).toBe(true);
    expect(createRun).toHaveBeenCalledExactlyOnceWith({
      data: {
        id: "run",
        projectId: "project",
        conversationId: "run",
        triggeredByUserId: null,
        status: "QUEUED",
      },
    });
    expect(update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "run" },
      data: {
        agentRunId: "run",
        agentRunProjectId: "project",
        status: "RESERVED",
        reason: null,
      },
    });
  });

  it.each(["QUEUED", "RESERVED"])(
    "skips %s runs when organization AI is disabled at claim time",
    async (status) => {
      const update = vi.fn();
      const createConversation = vi.fn();
      const createRun = vi.fn().mockResolvedValue({ count: 1 });
      const tx = {
        $queryRaw: vi.fn(),
        haloAutomationRun: {
          findFirst: vi.fn().mockResolvedValue({
            agentRunId: "run",
            status,
            automation: {
              project: {
                deletedAt: null,
                organization: { aiFeaturesEnabled: false },
              },
            },
          }),
          update,
        },
        inAppAgentConversation: { create: createConversation },
        inAppAgentRun: { updateMany: createRun },
      } as unknown as Prisma.TransactionClient;

      expect(await claimHaloAutomationRun(tx, "project", "run")).toBeNull();
      expect(update).toHaveBeenCalledWith({
        where: { id: "run" },
        data: {
          status: "SKIPPED",
          reason: "AI_FEATURES_DISABLED",
        },
      });
      expect(createConversation).not.toHaveBeenCalled();
      expect(createRun).not.toHaveBeenCalled();
    },
  );

  it("claims the linked queued agent run", async () => {
    const now = new Date("2026-12-02T09:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      const createRun = vi.fn().mockResolvedValue({ count: 1 });
      const tx = {
        $queryRaw: vi.fn(),
        haloAutomationRun: {
          findFirst: vi.fn().mockResolvedValue({
            agentRunId: "run",
            id: "run",
            automationId: "automation",
            manuallyTriggeredByUserId: null,
            approvedTools: [],
            createdAt: now,
            scheduledAt: null,
            automation: {
              approvedTools: [],
              createdByUserId: "owner",
              project: {
                deletedAt: null,
                orgId: "org",
                organization: { aiFeaturesEnabled: true },
              },
            },
          }),
          findMany: vi.fn().mockResolvedValue([]),
          update: vi.fn().mockResolvedValue({ id: "run" }),
        },
        organizationMembership: {
          findFirst: vi.fn().mockResolvedValue({
            role: "VIEWER",
            ProjectMemberships: [],
            groupMemberships: [],
          }),
        },
        inAppAgentConversation: { create: vi.fn() },
        inAppAgentRun: { updateMany: createRun },
      } as unknown as Prisma.TransactionClient;
      await claimHaloAutomationRun(tx, "project", "run");
      expect(createRun).toHaveBeenCalledWith({
        where: {
          id: "run",
          projectId: "project",
          status: "QUEUED",
          finishedAt: null,
        },
        data: expect.objectContaining({
          status: "RUNNING",
          claimedAt: now,
          heartbeatAt: now,
        }),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    {
      name: "paused",
      pausedAt: new Date("2026-12-02T08:59:00Z"),
      scheduledAt: new Date("2026-12-02T08:59:00Z"),
      deletedAt: null,
    },
    {
      name: "outside the start window",
      pausedAt: null,
      scheduledAt: new Date("2026-12-02T08:55:00Z"),
      deletedAt: null,
    },
    {
      name: "project deleted",
      pausedAt: null,
      scheduledAt: null,
      deletedAt: new Date("2026-12-02T08:59:00Z"),
    },
  ])(
    "does not claim a run when $name",
    async ({ pausedAt, scheduledAt, deletedAt }) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-02T09:00:00Z"));
      try {
        const createConversation = vi.fn();
        const createRun = vi.fn();
        const update = vi.fn();
        const tx = {
          $queryRaw: vi.fn(),
          haloAutomationRun: {
            findFirst: vi.fn().mockResolvedValue({
              agentRunId: "run",
              scheduledAt,
              automation: {
                pausedAt,
                project: {
                  deletedAt,
                  organization: { aiFeaturesEnabled: true },
                },
              },
            }),
            update,
          },
          inAppAgentConversation: { create: createConversation },
          inAppAgentRun: { updateMany: createRun },
        } as unknown as Prisma.TransactionClient;

        expect(await claimHaloAutomationRun(tx, "project", "run")).toBeNull();
        expect(createConversation).not.toHaveBeenCalled();
        expect(createRun).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("keeps a scheduled run queued when its automation already occupies a slot", async () => {
    const update = vi.fn();
    const createRun = vi.fn();
    const tx = {
      $queryRaw: vi.fn(),
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({
          agentRunId: "run",
          automationId: "automation",
          scheduledAt: new Date(),
          automation: {
            pausedAt: null,
            project: {
              deletedAt: null,
              organization: { aiFeaturesEnabled: true },
            },
          },
        }),
        findMany: vi.fn().mockResolvedValue([{ automationId: "automation" }]),
        update,
      },
      inAppAgentRun: { updateMany: createRun },
    } as unknown as Prisma.TransactionClient;

    expect(await claimHaloAutomationRun(tx, "project", "run")).toBeNull();
    expect(update).toHaveBeenCalledWith({
      where: { id: "run" },
      data: { reason: "PREVIOUS_RUN_STILL_ACTIVE" },
    });
    expect(createRun).not.toHaveBeenCalled();
  });

  it("sets a ten-minute deadline and uses the owner's current project role", async () => {
    const now = new Date("2026-12-02T09:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      const createRun = vi.fn().mockResolvedValue({ count: 1 });
      const update = vi.fn().mockResolvedValue({ id: "run" });
      const tx = {
        $queryRaw: vi.fn(),
        haloAutomationRun: {
          findFirst: vi.fn().mockResolvedValue({
            agentRunId: "run",
            id: "run",
            approvedTools: [],
            createdAt: now,
            scheduledAt: null,
            automation: {
              approvedTools: [],
              createdByUserId: "owner",
              project: {
                deletedAt: null,
                orgId: "org",
                organization: { aiFeaturesEnabled: true },
              },
            },
          }),
          findMany: vi.fn().mockResolvedValue([]),
          update,
        },
        organizationMembership: {
          findFirst: vi.fn().mockResolvedValue({
            role: "ADMIN",
            ProjectMemberships: [{ projectId: "project", role: "VIEWER" }],
            groupMemberships: [],
          }),
        },
        inAppAgentConversation: { create: vi.fn() },
        inAppAgentRun: { updateMany: createRun },
      } as unknown as Prisma.TransactionClient;
      const claimed = await claimHaloAutomationRun(tx, "project", "run");

      expect(claimed?.deadline).toBe(now.getTime() + 10 * 60_000);
      expect(claimed?.toolPolicy.available).toContain("listDatasets");
      expect(claimed?.toolPolicy.available).toContain("listPrompts");
      expect(claimed?.toolPolicy.available).not.toContain("createTextPrompt");
      expect(createRun).toHaveBeenCalledWith({
        where: {
          id: "run",
          projectId: "project",
          status: "QUEUED",
          finishedAt: null,
        },
        data: expect.objectContaining({
          claimedAt: now,
        }),
      });
      expect(update).toHaveBeenCalledWith({
        where: { id: "run" },
        data: { status: "RUNNING", reason: null },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips a run and pauses its automation when the owner loses access", async () => {
    const update = vi.fn();
    const pause = vi.fn();
    const skipQueuedRuns = vi.fn();
    const create = vi.fn();
    const tx = {
      $queryRaw: vi.fn(),
      haloAutomation: { update: pause },
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({
          agentRunId: "run",
          automationId: "automation",
          scheduledAt: null,
          createdAt: new Date(),
          automation: {
            createdByUserId: "owner",
            pausedAt: null,
            project: {
              deletedAt: null,
              orgId: "org",
              organization: { aiFeaturesEnabled: true },
            },
          },
        }),
        findMany: vi.fn().mockResolvedValue([]),
        update,
        updateMany: skipQueuedRuns,
      },
      organizationMembership: { findFirst: vi.fn().mockResolvedValue(null) },
      inAppAgentConversation: { create },
    } as unknown as Prisma.TransactionClient;

    expect(await claimHaloAutomationRun(tx, "project", "run")).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { id: "run" },
      data: {
        status: "SKIPPED",
        reason: "OWNER_ACCESS_REVOKED",
      },
    });
    expect(pause).toHaveBeenCalledWith({
      where: { id: "automation" },
      data: { pausedAt: expect.any(Date) },
    });
    expect(skipQueuedRuns).toHaveBeenCalledWith({
      where: {
        automationId: "automation",
        status: { in: ["QUEUED", "RESERVED"] },
        scheduledAt: { not: null },
      },
      data: {
        status: "SKIPPED",
        reason: "AUTOMATION_PAUSED",
      },
    });
  });

  it("renews the heartbeat only while the worker is still active", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const tx = {
      inAppAgentRun: { updateMany },
    } as unknown as Prisma.TransactionClient;
    const deadline = Date.now() + 10_000;
    expect(await renewHaloAutomationLease(tx, "project", "run", deadline)).toBe(
      false,
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: "run",
        projectId: "project",
        status: "RUNNING",
        finishedAt: null,
        heartbeatAt: { gt: expect.any(Date) },
      }),
      data: {
        heartbeatAt: expect.any(Date),
      },
    });
  });

  it("does not claim a manual reservation after its start window", async () => {
    const now = new Date("2026-12-02T09:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      const create = vi.fn();
      const tx = {
        $queryRaw: vi.fn(),
        haloAutomationRun: {
          findFirst: vi.fn().mockResolvedValue({
            agentRunId: "run",
            status: "RESERVED",
            scheduledAt: null,
            createdAt: new Date(
              now.getTime() - HALO_AUTOMATION_START_WINDOW_MS,
            ),
            automation: {
              project: {
                deletedAt: null,
                organization: { aiFeaturesEnabled: true },
              },
            },
          }),
        },
        inAppAgentConversation: { create },
      } as unknown as Prisma.TransactionClient;
      expect(await claimHaloAutomationRun(tx, "project", "run")).toBeNull();
      expect(create).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts reservations and live agent runs instead of occurrence running markers", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([{ automationId: "automation" }]);
    const tx = {
      haloAutomationRun: { findMany },
    } as unknown as Prisma.TransactionClient;
    expect(await haloAutomationCapacity(tx, "project", "automation")).toBe(
      "PREVIOUS_RUN_STILL_ACTIVE",
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { status: "RESERVED" },
            { agentRun: { is: { status: "RUNNING", finishedAt: null } } },
          ],
        }),
      }),
    );
  });

  it("enforces the project-wide capacity and allows a free slot", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        { automationId: "a" },
        { automationId: "b" },
        { automationId: "c" },
      ])
      .mockResolvedValueOnce([{ automationId: "a" }, { automationId: "b" }]);
    const tx = {
      haloAutomationRun: { findMany },
    } as unknown as Prisma.TransactionClient;
    expect(await haloAutomationCapacity(tx, "project", "other")).toBe(
      "PROJECT_CONCURRENCY_LIMIT",
    );
    expect(await haloAutomationCapacity(tx, "project", "other")).toBeNull();
  });

  it("distinguishes a lost worker from a deadline even when reconciliation is late", async () => {
    const now = new Date("2026-12-02T09:11:00Z");
    const claimedAt = new Date("2026-12-02T09:00:00Z");
    const outcomes: string[] = [];
    const tx = {
      $queryRaw: vi.fn(),
      inAppAgentRun: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "lost",
            claimedAt,
            heartbeatAt: claimedAt,
            cancelRequestedAt: null,
          },
          {
            id: "timeout",
            claimedAt,
            heartbeatAt: new Date("2026-12-02T09:09:30Z"),
            cancelRequestedAt: null,
          },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({ status: "RUNNING" }),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi
          .fn()
          .mockImplementation(({ data }: { data: { status: string } }) => {
            outcomes.push(data.status);
            return { count: 1 };
          }),
      },
    } as unknown as Prisma.TransactionClient;
    await reconcileHaloAutomationRuns(tx, "project", now);
    expect(outcomes.slice(0, 2)).toEqual(["FAILED", "TIMED_OUT"]);
    expect(tx.haloAutomationRun.updateMany).toHaveBeenCalledWith({
      where: {
        automation: { projectId: "project" },
        status: { in: ["RESERVED", "QUEUED"] },
        scheduledAt: null,
        reason: null,
        createdAt: {
          lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
        },
      },
      data: {
        status: "SKIPPED",
        reason: "NO_WORKER_AVAILABLE",
      },
    });
    expect(tx.haloAutomationRun.updateMany).toHaveBeenCalledWith({
      where: {
        automation: { projectId: "project" },
        status: { in: ["RESERVED", "QUEUED"] },
        scheduledAt: null,
        reason: { not: null },
        createdAt: {
          lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
        },
      },
      data: { status: "SKIPPED" },
    });
    expect(tx.inAppAgentRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({ cancelRequestedAt: null }),
          ]),
        }),
      }),
    );
  });
});
