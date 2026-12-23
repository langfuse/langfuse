import { describe, expect, it, vi } from "vitest";
import { type Prisma } from "@langfuse/shared/src/db";
import {
  checkHaloAutomationBudget,
  HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS,
  HALO_AUTOMATION_ORG_RUNS_PER_DAY,
} from "@langfuse/shared/in-app-agent/server/automationBudget";

describe("Halo automation organization budget", () => {
  const now = new Date("2026-12-07T12:00:00Z");

  function transaction(active: number, recent: number) {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(Array(active).fill({ id: "run" }))
      .mockResolvedValueOnce(Array(recent).fill({ id: "run" }));
    return {
      project: { findUnique: vi.fn().mockResolvedValue({ orgId: "org" }) },
      $queryRaw: vi.fn(),
      inAppAgentRun: { findMany },
    };
  }

  it("counts only automation runs across the whole organization", async () => {
    const tx = transaction(0, 0);
    expect(
      await checkHaloAutomationBudget(
        tx as unknown as Prisma.TransactionClient,
        "project",
        now,
      ),
    ).toBeNull();
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.inAppAgentRun.findMany).toHaveBeenNthCalledWith(1, {
      where: {
        project: { orgId: "org" },
        haloAutomationRun: { isNot: null },
        finishedAt: null,
      },
      select: { id: true },
      take: HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS,
    });
    expect(tx.inAppAgentRun.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        project: { orgId: "org" },
        haloAutomationRun: { isNot: null },
        createdAt: { gt: new Date("2026-12-06T12:00:00Z") },
      },
      select: { id: true },
      take: HALO_AUTOMATION_ORG_RUNS_PER_DAY,
    });
  });

  it("blocks when the active ceiling is reached", async () => {
    const tx = transaction(HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS, 0);
    expect(
      await checkHaloAutomationBudget(
        tx as unknown as Prisma.TransactionClient,
        "project",
        now,
      ),
    ).toBe("ORG_CONCURRENCY_LIMIT");
    expect(tx.inAppAgentRun.findMany).toHaveBeenCalledOnce();
  });

  it("blocks when the rolling daily budget is exhausted", async () => {
    const tx = transaction(0, HALO_AUTOMATION_ORG_RUNS_PER_DAY);
    expect(
      await checkHaloAutomationBudget(
        tx as unknown as Prisma.TransactionClient,
        "project",
        now,
      ),
    ).toBe("ORG_DAILY_BUDGET_EXHAUSTED");
  });

  it("admits a run just below both limits", async () => {
    const tx = transaction(
      HALO_AUTOMATION_ORG_MAX_ACTIVE_RUNS - 1,
      HALO_AUTOMATION_ORG_RUNS_PER_DAY - 1,
    );
    expect(
      await checkHaloAutomationBudget(
        tx as unknown as Prisma.TransactionClient,
        "project",
        now,
      ),
    ).toBeNull();
  });
});
