import { type Prisma } from "../../db";
import { ForbiddenError } from "../../errors/ForbiddenError";
import {
  InAppAgentRunErrorCode,
  InAppAgentRunStatus,
} from "../../features/inAppAgent/types";
import { createHaloAutomationToolPolicy } from "./mcpPolicy";
import { HALO_AUTOMATION_START_WINDOW_MS } from "./automationOccurrences";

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
      OR: [
        { status: "RESERVED" },
        {
          agentRun: {
            is: { status: InAppAgentRunStatus.RUNNING, finishedAt: null },
          },
        },
      ],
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
          project: { select: { deletedAt: true } },
        },
      },
    },
  });
  if (!run) return null;
  if (run.automation.project.deletedAt) return null;

  const now = new Date();
  if (
    run.status === "RESERVED" &&
    run.createdAt.getTime() + HALO_AUTOMATION_START_WINDOW_MS <= now.getTime()
  ) {
    return null;
  }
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
  await tx.inAppAgentConversation.create({
    data: {
      id: run.id,
      projectId,
      title: run.automation.name,
    },
  });
  await tx.inAppAgentRun.create({
    data: {
      id: run.id,
      projectId,
      conversationId: run.id,
      haloAutomationRunId: run.id,
      triggeredByUserId: run.triggeredByUserId,
      status: InAppAgentRunStatus.RUNNING,
      claimedAt: now,
      heartbeatAt: now,
      expiresAt: new Date(deadline),
      leaseExpiresAt: new Date(Math.min(deadline, now.getTime() + LEASE_MS)),
    },
  });
  const claimed = await tx.haloAutomationRun.update({
    where: { id: runId },
    data: {
      status: "RUNNING",
      reason: null,
      startedAt: now,
      effectiveDurationSeconds,
      conversationId: run.id,
    },
  });
  return {
    run: claimed,
    automation: run.automation,
    deadline,
    toolPolicy: createHaloAutomationToolPolicy(
      run.capabilities.filter((scope) =>
        run.automation.capabilities.includes(scope),
      ),
    ),
  };
}

export async function renewHaloAutomationLease(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
  deadline: number,
) {
  const now = new Date();
  const leaseExpiresAt = new Date(Math.min(deadline, now.getTime() + LEASE_MS));
  const renewed = await tx.inAppAgentRun.updateMany({
    where: {
      id: runId,
      projectId,
      status: InAppAgentRunStatus.RUNNING,
      finishedAt: null,
      cancelRequestedAt: null,
      leaseExpiresAt: { gt: now },
      expiresAt: { gt: now },
    },
    data: { leaseExpiresAt, heartbeatAt: now },
  });
  return renewed.count > 0;
}

export async function assertHaloAutomationLease(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
) {
  const running = await tx.inAppAgentRun.findFirst({
    where: {
      id: runId,
      projectId,
      haloAutomationRun: { is: { automation: { projectId, deletedAt: null } } },
      status: InAppAgentRunStatus.RUNNING,
      finishedAt: null,
      cancelRequestedAt: null,
      leaseExpiresAt: { gt: new Date() },
      expiresAt: { gt: new Date() },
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
) {
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      agentRun: {
        is: {
          status: InAppAgentRunStatus.RUNNING,
          finishedAt: null,
          cancelRequestedAt: null,
          leaseExpiresAt: { gt: new Date() },
          expiresAt: { gt: new Date() },
        },
      },
      automation: {
        projectId,
        deletedAt: null,
        project: { deletedAt: null, organization: { aiFeaturesEnabled: true } },
      },
    },
    select: {
      capabilities: true,
      automation: { select: { capabilities: true } },
    },
  });
  if (!run) {
    throw new ForbiddenError(
      "The Halo automation run is no longer authorized.",
    );
  }
  // A grant added after scheduling cannot widen a run, but revocations apply immediately.
  return createHaloAutomationToolPolicy(
    run.capabilities.filter((scope) =>
      run.automation.capabilities.includes(scope),
    ),
  ).available;
}

export async function reconcileHaloAutomationRuns(
  tx: Prisma.TransactionClient,
  projectId: string,
  now: Date,
) {
  await lockHaloAutomationProject(tx, projectId);
  const runsWithExpiredLeases = await tx.inAppAgentRun.findMany({
    where: {
      projectId,
      haloAutomationRunId: { not: null },
      status: InAppAgentRunStatus.RUNNING,
      finishedAt: null,
      OR: [{ leaseExpiresAt: { lte: now } }, { expiresAt: { lte: now } }],
    },
    select: {
      id: true,
      expiresAt: true,
      leaseExpiresAt: true,
      cancelRequestedAt: true,
    },
  });
  for (const run of runsWithExpiredLeases) {
    // Renewals are capped at the deadline. An earlier expiry means the worker stopped renewing.
    const timedOut =
      run.expiresAt !== null &&
      run.leaseExpiresAt?.getTime() === run.expiresAt.getTime();
    const status = (() => {
      if (run.cancelRequestedAt) return "CANCELED";
      if (timedOut) return "TIMED_OUT";
      return "FAILED";
    })();
    await finalizeHaloAutomationRun(tx, projectId, run.id, {
      where: { id: run.id, status: "RUNNING" },
      agentWhere: {
        cancelRequestedAt: run.cancelRequestedAt,
        OR: [{ leaseExpiresAt: { lte: now } }, { expiresAt: { lte: now } }],
      },
      data: {
        status,
        reason: run.cancelRequestedAt || timedOut ? null : "WORKER_LOST",
        finishedAt: now,
      },
    });
  }
  // Reflect terminal agent transitions made outside the automation scheduler.
  const settled = await tx.haloAutomationRun.findMany({
    where: {
      automation: { projectId },
      status: "RUNNING",
      agentRun: { is: { finishedAt: { not: null } } },
    },
    select: {
      id: true,
      agentRun: { select: { status: true, finishedAt: true, errorCode: true } },
    },
  });
  for (const { id, agentRun } of settled) {
    if (!agentRun?.finishedAt) continue;
    const status = (() => {
      if (agentRun.status === InAppAgentRunStatus.SUCCEEDED) return "SUCCEEDED";
      if (agentRun.status === InAppAgentRunStatus.CANCELLED) return "CANCELED";
      if (agentRun.errorCode === InAppAgentRunErrorCode.RUN_TIMEOUT)
        return "TIMED_OUT";
      return "FAILED";
    })();
    await tx.haloAutomationRun.updateMany({
      where: { id, status: "RUNNING" },
      data: {
        status,
        reason:
          agentRun.errorCode === InAppAgentRunErrorCode.WORKER_LOST
            ? "WORKER_LOST"
            : null,
        finishedAt: agentRun.finishedAt,
      },
    });
  }

  await tx.haloAutomationRun.updateMany({
    where: {
      automation: { projectId },
      status: "RESERVED",
      createdAt: {
        lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
      },
    },
    data: { status: "SKIPPED", reason: "NO_WORKER_AVAILABLE", finishedAt: now },
  });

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
    agentWhere?: Prisma.InAppAgentRunWhereInput;
    data: {
      status: keyof typeof transcriptStatuses;
      reason: string | null;
      finishedAt: Date;
    };
  },
) {
  // Serialize finalization with transcript writes and other occurrence transitions.
  await tx.$queryRaw`SELECT id FROM halo_automation_runs WHERE id = ${runId} FOR UPDATE`;
  const occurrence = await tx.haloAutomationRun.findFirst({
    where: {
      AND: [{ id: runId, automation: { projectId } }, transition.where],
    },
    select: { status: true },
  });
  if (!occurrence) return;
  if (occurrence.status === "RUNNING") {
    const errorCode = (() => {
      if (transition.data.status === "TIMED_OUT")
        return InAppAgentRunErrorCode.RUN_TIMEOUT;
      if (transition.data.reason === "WORKER_LOST")
        return InAppAgentRunErrorCode.WORKER_LOST;
      if (transition.data.status === "FAILED")
        return InAppAgentRunErrorCode.AGENT_ERROR;
      return null;
    })();
    const updated = await tx.inAppAgentRun.updateMany({
      where: {
        AND: [
          {
            id: runId,
            projectId,
            status: InAppAgentRunStatus.RUNNING,
            finishedAt: null,
          },
          transition.agentWhere ?? {},
        ],
      },
      data: {
        status: transcriptStatuses[transition.data.status],
        finishedAt: transition.data.finishedAt,
        errorCode,
      },
    });
    if (!updated.count) return;
  }
  await tx.haloAutomationRun.updateMany({
    where: {
      AND: [{ id: runId, automation: { projectId } }, transition.where],
    },
    data: transition.data,
  });
}
