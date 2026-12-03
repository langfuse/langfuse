import { type Prisma } from "../../db";
import { ForbiddenError } from "../../errors/ForbiddenError";
import { InAppAgentRunStatus } from "../../features/inAppAgent/types";
import { getEffectiveProjectRole } from "../../server/auth/userProjectRoleAuth";
import { createHaloAutomationToolPolicy } from "./mcpPolicy";
import { HALO_AUTOMATION_START_WINDOW_MS } from "./automationOccurrences";
import { hasInternalAccess } from "../../utils/hasInternalAccess";

export const HALO_AUTOMATION_PROJECT_CONCURRENCY = 3;
const LEASE_MS = 30_000;
const occupyingStatuses = ["RESERVED", "RUNNING"];

export async function lockHaloAutomationProject(
  tx: Prisma.TransactionClient,
  projectId: string,
) {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR NO KEY UPDATE`;
}

export async function haloAutomationCapacity(
  tx: Prisma.TransactionClient,
  projectId: string,
  automationId: string,
) {
  const occupied = await tx.haloAutomationRun.findMany({
    where: {
      automation: { projectId },
      status: { in: occupyingStatuses },
    },
    select: { automationId: true },
    take: HALO_AUTOMATION_PROJECT_CONCURRENCY,
  });
  if (occupied.some((run) => run.automationId === automationId)) {
    return "PREVIOUS_RUN_STILL_ACTIVE";
  }
  if (occupied.length >= HALO_AUTOMATION_PROJECT_CONCURRENCY) {
    return "PROJECT_CONCURRENCY_LIMIT";
  }
  return null;
}

export async function claimHaloAutomationRun(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
  platformDurationSeconds: number,
  isExperimentalFeaturesEnabled: boolean,
) {
  await lockHaloAutomationProject(tx, projectId);
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      automation: { projectId, deletedAt: null },
      status: { in: ["QUEUED", "RESERVED"] },
    },
    include: {
      automation: {
        include: {
          creator: { select: { email: true } },
          project: { select: { orgId: true, deletedAt: true } },
        },
      },
    },
  });
  if (!run) return null;
  const { creatorId, creator, project } = run.automation;
  if (!creatorId || project.deletedAt) return null;
  if (
    !hasInternalAccess({ email: creator?.email, isExperimentalFeaturesEnabled })
  ) {
    return null;
  }
  const role = await getEffectiveProjectRole(
    tx,
    creatorId,
    projectId,
    project.orgId,
  );
  if (!role) return null;

  const now = new Date();
  if (run.scheduledAt) {
    const startWindowClosesAt =
      run.scheduledAt.getTime() + HALO_AUTOMATION_START_WINDOW_MS;
    if (run.automation.pausedAt || startWindowClosesAt <= now.getTime()) {
      return null;
    }
    // Manual runs already hold a slot through their RESERVED status.
    const capacityConflict = await haloAutomationCapacity(
      tx,
      projectId,
      run.automationId,
    );
    if (capacityConflict) {
      await tx.haloAutomationRun.update({
        where: { id: runId },
        data: { reason: capacityConflict },
      });
      return null;
    }
  }

  const effectiveDurationSeconds = Math.min(
    run.requestedDurationSeconds,
    platformDurationSeconds,
  );
  const deadline = now.getTime() + effectiveDurationSeconds * 1_000;
  const claimed = await tx.haloAutomationRun.update({
    where: { id: runId },
    data: {
      status: "RUNNING",
      reason: null,
      startedAt: now,
      effectiveDurationSeconds,
      leaseExpiresAt: new Date(Math.min(deadline, now.getTime() + LEASE_MS)),
    },
  });
  return {
    run: claimed,
    automation: run.automation,
    deadline,
    toolPolicy: createHaloAutomationToolPolicy(run.capabilities, role),
  };
}

export async function renewHaloAutomationLease(
  tx: Prisma.TransactionClient,
  runId: string,
  deadline: number,
) {
  const now = new Date();
  const leaseExpiresAt = new Date(Math.min(deadline, now.getTime() + LEASE_MS));
  const renewed = await tx.haloAutomationRun.updateMany({
    where: { id: runId, status: "RUNNING", leaseExpiresAt: { gt: now } },
    data: { leaseExpiresAt },
  });
  return renewed.count > 0;
}

export async function assertHaloAutomationLease(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
) {
  const running = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      automation: { projectId, deletedAt: null },
      status: "RUNNING",
      leaseExpiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  if (!running)
    throw new Error("Halo automation run no longer owns its lease.");
}

export async function authorizeHaloAutomationTools(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
  isExperimentalFeaturesEnabled: boolean,
) {
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      status: "RUNNING",
      leaseExpiresAt: { gt: new Date() },
      automation: {
        projectId,
        deletedAt: null,
        project: { deletedAt: null, organization: { aiFeaturesEnabled: true } },
      },
    },
    select: {
      capabilities: true,
      automation: {
        select: {
          creatorId: true,
          creator: { select: { email: true } },
          project: { select: { orgId: true } },
        },
      },
    },
  });
  if (
    !run?.automation.creatorId ||
    !hasInternalAccess({
      email: run.automation.creator?.email,
      isExperimentalFeaturesEnabled,
    })
  ) {
    throw new ForbiddenError(
      "The Halo automation run is no longer authorized.",
    );
  }
  const role = await getEffectiveProjectRole(
    tx,
    run.automation.creatorId,
    projectId,
    run.automation.project.orgId,
  );
  if (!role) {
    throw new ForbiddenError(
      "The Halo automation run is no longer authorized.",
    );
  }
  return createHaloAutomationToolPolicy(run.capabilities, role).available;
}

export async function reconcileHaloAutomationRuns(
  tx: Prisma.TransactionClient,
  projectId: string,
  now: Date,
) {
  await lockHaloAutomationProject(tx, projectId);
  const runsWithExpiredLeases = await tx.haloAutomationRun.findMany({
    where: {
      automation: { projectId },
      status: "RUNNING",
      leaseExpiresAt: { lte: now },
    },
    select: {
      id: true,
      startedAt: true,
      effectiveDurationSeconds: true,
      leaseExpiresAt: true,
    },
  });
  for (const run of runsWithExpiredLeases) {
    // Renewals are capped at the deadline. An earlier expiry means the worker stopped renewing.
    const timedOut =
      run.startedAt !== null &&
      run.effectiveDurationSeconds !== null &&
      run.leaseExpiresAt?.getTime() ===
        run.startedAt.getTime() + run.effectiveDurationSeconds * 1_000;
    await finalizeHaloAutomationRun(tx, projectId, run.id, {
      where: { id: run.id, status: "RUNNING", leaseExpiresAt: { lte: now } },
      data: {
        status: timedOut ? "TIMED_OUT" : "FAILED",
        reason: timedOut ? null : "WORKER_LOST",
        finishedAt: now,
      },
    });
  }

  const expiredScheduledRuns = {
    automation: { projectId },
    status: "QUEUED",
    scheduledAt: {
      lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
    },
  };
  await tx.haloAutomationRun.updateMany({
    where: { ...expiredScheduledRuns, reason: null, dispatchedAt: null },
    data: {
      status: "SKIPPED",
      reason: "SCHEDULER_UNAVAILABLE",
      finishedAt: now,
    },
  });
  await tx.haloAutomationRun.updateMany({
    where: {
      ...expiredScheduledRuns,
      reason: null,
      dispatchedAt: { not: null },
    },
    data: { status: "SKIPPED", reason: "NO_WORKER_AVAILABLE", finishedAt: now },
  });
  await tx.haloAutomationRun.updateMany({
    where: expiredScheduledRuns,
    data: { status: "SKIPPED", finishedAt: now },
  });
}

const transcriptStatuses = {
  SUCCEEDED: InAppAgentRunStatus.SUCCEEDED,
  CANCELED: InAppAgentRunStatus.CANCELLED,
  FAILED: InAppAgentRunStatus.FAILED,
  TIMED_OUT: InAppAgentRunStatus.FAILED,
} as const;

export async function cancelHaloAutomationRuns(
  tx: Prisma.TransactionClient,
  projectId: string,
  automationId: string,
  finishedAt: Date,
  reason: string | null,
) {
  const where = {
    automationId,
    automation: { projectId },
    status: { in: occupyingStatuses },
  };
  const runs = await tx.haloAutomationRun.findMany({
    where,
    select: { id: true },
  });
  for (const { id } of runs) {
    await finalizeHaloAutomationRun(tx, projectId, id, {
      where,
      data: { status: "CANCELED", reason, finishedAt },
    });
  }
}

export async function finalizeHaloAutomationRun(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
  transition: {
    where: Prisma.HaloAutomationRunWhereInput;
    data: {
      status: keyof typeof transcriptStatuses;
      reason: string | null;
      finishedAt: Date;
    };
  },
) {
  const updated = await tx.haloAutomationRun.updateMany({
    where: {
      AND: [{ id: runId, automation: { projectId } }, transition.where],
    },
    data: transition.data,
  });
  if (updated.count === 0) return;
  await tx.inAppAgentRun.updateMany({
    where: { id: runId, projectId, finishedAt: null },
    data: {
      status: transcriptStatuses[transition.data.status],
      finishedAt: transition.data.finishedAt,
    },
  });
}
