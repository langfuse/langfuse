import { describe, expect, it, vi } from "vitest";
import { type Prisma } from "../../db";
import { InAppAgentRunStatus } from "../../features/inAppAgent/types";
import {
  authorizeHaloAutomationTools,
  finalizeHaloAutomationRun,
} from "./automationExecution";
import { getEffectiveProjectRole } from "../../server/auth/userProjectRoleAuth";

vi.mock("../../db", () => import("@prisma/client"));
vi.mock("../../server/auth/userProjectRoleAuth", () => ({
  getEffectiveProjectRole: vi.fn(),
}));

describe("Halo automation authorization", () => {
  it("denies an active run after its creator loses project access", async () => {
    vi.mocked(getEffectiveProjectRole)
      .mockResolvedValueOnce("ADMIN")
      .mockResolvedValueOnce(undefined);
    const tx = {
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({
          capabilities: ["datasets:read"],
          automation: {
            creatorId: "creator",
            creator: { email: "creator@langfuse.com" },
            project: { orgId: "org" },
          },
        }),
      },
    } as unknown as Prisma.TransactionClient;

    expect(
      await authorizeHaloAutomationTools(tx, "project", "run", false),
    ).toContain("listDatasets");
    await expect(
      authorizeHaloAutomationTools(tx, "project", "run", false),
    ).rejects.toMatchObject({
      httpCode: 403,
    });
  });

  it("denies tools after internal eligibility is lost even if project access remains", async () => {
    vi.mocked(getEffectiveProjectRole).mockResolvedValue("ADMIN");
    const tx = {
      haloAutomationRun: {
        findFirst: vi.fn().mockResolvedValue({
          capabilities: ["datasets:read"],
          automation: {
            creatorId: "creator",
            creator: { email: "creator@example.com" },
            project: { orgId: "org" },
          },
        }),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(
      authorizeHaloAutomationTools(tx, "project", "run", false),
    ).rejects.toMatchObject({ httpCode: 403 });
  });
});

describe("finalizeHaloAutomationRun", () => {
  it("finalizes the transcript only when the Halo status transition succeeds", async () => {
    const updateTranscript = vi.fn();
    const tx = {
      haloAutomationRun: {
        updateMany: vi
          .fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 }),
      },
      inAppAgentRun: { updateMany: updateTranscript },
    } as unknown as Prisma.TransactionClient;
    const finishedAt = new Date("2026-12-02T09:00:00Z");
    const transition = {
      where: { status: "RUNNING" },
      data: { status: "TIMED_OUT", reason: null, finishedAt },
    } as const;

    await finalizeHaloAutomationRun(tx, "project", "run", transition);
    expect(updateTranscript).not.toHaveBeenCalled();
    await finalizeHaloAutomationRun(tx, "project", "run", transition);
    expect(updateTranscript).toHaveBeenCalledWith({
      where: { id: "run", projectId: "project", finishedAt: null },
      data: { status: InAppAgentRunStatus.FAILED, finishedAt },
    });
  });
});
