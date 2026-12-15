import type { HaloAutomationRun, Prisma } from "../../db";
import type {
  HaloAutomationRunReason,
  HaloAutomationRunStatus,
} from "../automationRunTypes";
import { ForbiddenError } from "../../errors/ForbiddenError";
import {
  groupRoleGrants,
  resolveProjectRole,
  resolveProjectScopes,
} from "../../features/rbac/effectiveAccess";
import { projectRoleAccessRights } from "../../features/rbac/projectAccessRights";
import {
  InAppAgentRunErrorCode,
  InAppAgentRunStatus,
} from "../../features/inAppAgent/types";
import { createHaloAutomationToolPolicy } from "./mcpPolicy";
import { evaluateInAppAgentAvailabilityFromData } from "./modelConfig";
import {
  getInAppAgentModelConfig,
  isInAppAgentInstanceEnabled,
} from "./modelProvider";
import { HALO_AUTOMATION_START_WINDOW_MS } from "./automationOccurrences";
import {
  HALO_AUTOMATION_RUN_MAX_DURATION_MS,
  IN_APP_AGENT_HEARTBEAT_STALE_MS,
} from "./tunables";

export const HALO_AUTOMATION_PROJECT_CONCURRENCY = 3;

function heartbeatCutoff(now: Date) {
  return new Date(now.getTime() - IN_APP_AGENT_HEARTBEAT_STALE_MS);
}

async function getOwnerProjectScopes(
  tx: Prisma.TransactionClient,
  projectId: string,
  orgId: string,
  createdByUserId: string | null,
) {
  if (!createdByUserId) return null;
  const membership = await tx.organizationMembership.findFirst({
    where: { orgId, userId: createdByUserId },
    select: {
      role: true,
      ProjectMemberships: {
        where: { projectId },
        select: { projectId: true, role: true },
      },
      groupMemberships: {
        where: { group: { orgId } },
        select: {
          group: {
            select: {
              roleAssignments: {
                where: {
                  orgId,
                  systemRole: {
                    in: [
                      "OWNER",
                      "ADMIN",
                      "MEMBER",
                      "VIEWER",
                      "NONE",
                      "AI_GATEWAY",
                    ],
                  },
                  AND: [
                    { OR: [{ projectId: null }, { projectId }] },
                    {
                      OR: [
                        { expiresAt: null },
                        { expiresAt: { gt: new Date() } },
                      ],
                    },
                  ],
                },
                select: { projectId: true, systemRole: true },
              },
            },
          },
        },
      },
    },
  });
  if (!membership) return null;
  const access = {
    projectId,
    projectMemberships: membership.ProjectMemberships,
    orgMembershipRole: membership.role,
  };
  const scopes =
    resolveProjectScopes({
      ...access,
      groupRoles: groupRoleGrants(
        membership.groupMemberships.map(({ group }) => group),
      ),
    }) ?? projectRoleAccessRights[resolveProjectRole(access)];
  return scopes.includes("project:read") ? scopes : null;
}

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
): Promise<HaloAutomationRunReason | null> {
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

const claimAutomationInclude = {
  project: {
    select: {
      deletedAt: true,
      orgId: true,
      inAppAgentModelConfigs: {
        take: 1,
        include: { llmApiKey: true },
      },
      organization: {
        select: {
          aiFeaturesEnabled: true,
          inAppAgentModelConfigs: {
            where: { projectId: null },
            take: 1,
            include: { llmApiKey: true },
          },
        },
      },
    },
  },
} satisfies Prisma.HaloAutomationInclude;

type ClaimedHaloAutomationRun = {
  run: HaloAutomationRun;
  ownerUserId: string;
  automation: Prisma.HaloAutomationGetPayload<{
    include: typeof claimAutomationInclude;
  }>;
  deadline: number;
  toolPolicy: ReturnType<typeof createHaloAutomationToolPolicy>;
};

export async function prepareHaloAutomationRun(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
) {
  await lockHaloAutomationProject(tx, projectId);
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      status: { in: ["QUEUED", "RESERVED"] },
      automation: { projectId, deletedAt: null },
      OR: [{ scheduledAt: null }, { automation: { pausedAt: null } }],
    },
    include: { automation: { select: { name: true } } },
  });
  if (!run) return false;
  if (run.agentRunId) return true;

  const capacityConflict = await haloAutomationCapacity(
    tx,
    projectId,
    run.automationId,
  );
  if (capacityConflict) {
    await tx.haloAutomationRun.update({
      where: { id: runId },
      data: run.scheduledAt
        ? { reason: capacityConflict }
        : { reason: capacityConflict, status: "SKIPPED" },
    });
    return false;
  }

  await tx.inAppAgentConversation.create({
    data: { id: runId, projectId, title: run.automation.name },
  });
  await tx.inAppAgentRun.create({
    data: {
      id: runId,
      projectId,
      conversationId: runId,
      triggeredByUserId: run.manuallyTriggeredByUserId,
      status: InAppAgentRunStatus.QUEUED,
    },
  });
  await tx.haloAutomationRun.update({
    where: { id: runId },
    data: {
      agentRunId: runId,
      agentRunProjectId: projectId,
      status: "RESERVED",
      reason: null,
    },
  });
  return true;
}

export async function claimHaloAutomationRun(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
  agentRunId?: string,
): Promise<ClaimedHaloAutomationRun | null> {
  await lockHaloAutomationProject(tx, projectId);
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      automation: { projectId, deletedAt: null },
      status: { in: ["QUEUED", "RESERVED"] },
    },
    include: {
      automation: { include: claimAutomationInclude },
    },
  });
  if (
    !run?.agentRunId ||
    (agentRunId !== undefined && run.agentRunId !== agentRunId)
  ) {
    return null;
  }
  if (run.automation.project.deletedAt) return null;

  const now = new Date();
  const availability = evaluateInAppAgentAvailabilityFromData({
    instanceEnabled: isInAppAgentInstanceEnabled(),
    instanceModel: getInAppAgentModelConfig(),
    organizationId: run.automation.project.orgId,
    projectId,
    aiFeaturesEnabled: run.automation.project.organization.aiFeaturesEnabled,
    projectConfig: run.automation.project.inAppAgentModelConfigs?.[0] ?? null,
    organizationConfig:
      run.automation.project.organization.inAppAgentModelConfigs?.[0] ?? null,
  });
  if (!availability.available) {
    await tx.haloAutomationRun.update({
      where: { id: runId },
      data: {
        status: "SKIPPED",
        reason:
          availability.reason === "ai_features_disabled"
            ? "AI_FEATURES_DISABLED"
            : "HALO_MODEL_UNAVAILABLE",
      },
    });
    return null;
  }
  if (
    !run.scheduledAt &&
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
  }
  // Existing reservations already hold a slot.
  if (run.status !== "RESERVED") {
    const capacityConflict = await haloAutomationCapacity(
      tx,
      projectId,
      run.automationId,
    );
    if (capacityConflict) {
      await tx.haloAutomationRun.update({
        where: { id: runId },
        data: run.scheduledAt
          ? { reason: capacityConflict }
          : { reason: capacityConflict, status: "SKIPPED" },
      });
      return null;
    }
  }

  const ownerUserId = run.automation.createdByUserId;
  const scopes = await getOwnerProjectScopes(
    tx,
    projectId,
    run.automation.project.orgId,
    ownerUserId,
  );
  if (!ownerUserId || !scopes) {
    await tx.haloAutomationRun.update({
      where: { id: runId },
      data: {
        status: "SKIPPED",
        reason: "OWNER_ACCESS_REVOKED",
      },
    });
    if (!run.automation.pausedAt) {
      await tx.haloAutomation.update({
        where: { id: run.automationId },
        data: { pausedAt: now },
      });
      await tx.haloAutomationRun.updateMany({
        where: {
          automationId: run.automationId,
          status: { in: ["QUEUED", "RESERVED"] },
          scheduledAt: { not: null },
        },
        data: {
          status: "SKIPPED",
          reason: "AUTOMATION_PAUSED",
        },
      });
    }
    return null;
  }

  const deadline = now.getTime() + HALO_AUTOMATION_RUN_MAX_DURATION_MS;
  const claimedAgent = await tx.inAppAgentRun.updateMany({
    where: {
      id: run.agentRunId,
      projectId,
      status: InAppAgentRunStatus.QUEUED,
      finishedAt: null,
    },
    data: {
      status: InAppAgentRunStatus.RUNNING,
      claimedAt: now,
      heartbeatAt: now,
    },
  });
  if (!claimedAgent.count) return null;
  const claimed = await tx.haloAutomationRun.update({
    where: { id: runId },
    data: {
      status: "RUNNING",
      reason: null,
    },
  });
  return {
    run: claimed,
    ownerUserId,
    automation: run.automation,
    deadline,
    toolPolicy: createHaloAutomationToolPolicy(scopes),
  };
}

export async function renewHaloAutomationLease(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
  deadline: number,
) {
  const now = new Date();
  if (now.getTime() >= deadline) return false;
  const renewed = await tx.inAppAgentRun.updateMany({
    where: {
      id: runId,
      projectId,
      status: InAppAgentRunStatus.RUNNING,
      finishedAt: null,
      cancelRequestedAt: null,
      heartbeatAt: { gt: heartbeatCutoff(now) },
    },
    data: { heartbeatAt: now },
  });
  return renewed.count > 0;
}

function activeAutomationAgent(now: Date) {
  return {
    claimedAt: {
      gt: new Date(now.getTime() - HALO_AUTOMATION_RUN_MAX_DURATION_MS),
    },
    status: InAppAgentRunStatus.RUNNING,
    finishedAt: null,
    cancelRequestedAt: null,
    heartbeatAt: { gt: heartbeatCutoff(now) },
  };
}

export async function hasActiveHaloAutomationLease(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
) {
  const now = new Date();
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      status: "RUNNING",
      automation: { projectId, deletedAt: null },
      agentRun: { is: activeAutomationAgent(now) },
    },
    select: { id: true },
  });
  return run != null;
}

export async function assertHaloAutomationLease(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
) {
  if (!(await hasActiveHaloAutomationLease(tx, projectId, runId))) {
    throw new Error("Halo automation run no longer owns its lease.");
  }
}

export async function authorizeHaloAutomationTools(
  tx: Prisma.TransactionClient,
  projectId: string,
  runId: string,
) {
  const now = new Date();
  const run = await tx.haloAutomationRun.findFirst({
    where: {
      id: runId,
      status: "RUNNING",
      agentRun: { is: activeAutomationAgent(now) },
      automation: {
        projectId,
        deletedAt: null,
        project: { deletedAt: null },
      },
    },
    select: {
      automation: {
        select: {
          createdByUserId: true,
          project: {
            select: {
              orgId: true,
              inAppAgentModelConfigs: {
                take: 1,
                include: { llmApiKey: true },
              },
              organization: {
                select: {
                  aiFeaturesEnabled: true,
                  inAppAgentModelConfigs: {
                    where: { projectId: null },
                    take: 1,
                    include: { llmApiKey: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!run) {
    throw new ForbiddenError(
      "The Halo automation run is no longer authorized.",
    );
  }
  const availability = evaluateInAppAgentAvailabilityFromData({
    instanceEnabled: isInAppAgentInstanceEnabled(),
    instanceModel: getInAppAgentModelConfig(),
    organizationId: run.automation.project.orgId,
    projectId,
    aiFeaturesEnabled: run.automation.project.organization.aiFeaturesEnabled,
    projectConfig: run.automation.project.inAppAgentModelConfigs?.[0] ?? null,
    organizationConfig:
      run.automation.project.organization.inAppAgentModelConfigs?.[0] ?? null,
  });
  if (!availability.available) {
    throw new ForbiddenError(
      "The Halo automation run is no longer authorized.",
    );
  }
  const scopes = await getOwnerProjectScopes(
    tx,
    projectId,
    run.automation.project.orgId,
    run.automation.createdByUserId,
  );
  if (!scopes) {
    throw new ForbiddenError(
      "The Halo automation run is no longer authorized.",
    );
  }
  return createHaloAutomationToolPolicy(scopes).available;
}

export async function reconcileHaloAutomationRuns(
  tx: Prisma.TransactionClient,
  projectId: string,
  now: Date,
) {
  await lockHaloAutomationProject(tx, projectId);
  const running = await tx.inAppAgentRun.findMany({
    where: {
      projectId,
      haloAutomationRun: { isNot: null },
      status: InAppAgentRunStatus.RUNNING,
      finishedAt: null,
    },
    select: {
      id: true,
      claimedAt: true,
      heartbeatAt: true,
      cancelRequestedAt: true,
    },
  });
  for (const run of running) {
    if (!run.claimedAt) continue;
    const deadline =
      run.claimedAt.getTime() + HALO_AUTOMATION_RUN_MAX_DURATION_MS;
    const staleAt =
      (run.heartbeatAt ?? run.claimedAt).getTime() +
      IN_APP_AGENT_HEARTBEAT_STALE_MS;
    if (now.getTime() < Math.min(deadline, staleAt)) continue;
    const timedOut = deadline <= staleAt;
    const status: HaloAutomationRunStatus = (() => {
      if (run.cancelRequestedAt) return "CANCELED";
      if (timedOut) return "TIMED_OUT";
      return "FAILED";
    })();
    await finalizeHaloAutomationRun(tx, projectId, run.id, {
      where: { id: run.id, status: "RUNNING" },
      agentWhere: {
        cancelRequestedAt: run.cancelRequestedAt,
        claimedAt: run.claimedAt,
        heartbeatAt: run.heartbeatAt,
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
      },
    });
  }

  await tx.haloAutomationRun.updateMany({
    where: {
      automation: { projectId },
      status: { in: ["RESERVED", "QUEUED"] },
      scheduledAt: null,
      reason: null,
      createdAt: {
        lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
      },
    },
    data: { status: "SKIPPED", reason: "NO_WORKER_AVAILABLE" },
  });
  await tx.haloAutomationRun.updateMany({
    where: {
      automation: { projectId },
      status: { in: ["RESERVED", "QUEUED"] },
      scheduledAt: null,
      reason: { not: null },
      createdAt: {
        lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
      },
    },
    data: { status: "SKIPPED" },
  });

  const expiredScheduledRuns: Prisma.HaloAutomationRunWhereInput = {
    automation: { projectId },
    status: { in: ["QUEUED", "RESERVED"] },
    scheduledAt: {
      lte: new Date(now.getTime() - HALO_AUTOMATION_START_WINDOW_MS),
    },
  };
  await tx.haloAutomationRun.updateMany({
    where: { ...expiredScheduledRuns, reason: null, agentRunId: null },
    data: {
      status: "SKIPPED",
      reason: "SCHEDULER_UNAVAILABLE",
    },
  });
  await tx.haloAutomationRun.updateMany({
    where: {
      ...expiredScheduledRuns,
      reason: null,
      agentRunId: { not: null },
    },
    data: { status: "SKIPPED", reason: "NO_WORKER_AVAILABLE" },
  });
  await tx.haloAutomationRun.updateMany({
    where: expiredScheduledRuns,
    data: { status: "SKIPPED" },
  });
  await tx.inAppAgentRun.updateMany({
    where: {
      projectId,
      status: InAppAgentRunStatus.QUEUED,
      haloAutomationRun: { is: { status: { in: ["SKIPPED", "CANCELED"] } } },
    },
    data: { status: InAppAgentRunStatus.CANCELLED, finishedAt: now },
  });
}

const transcriptStatuses = {
  SUCCEEDED: InAppAgentRunStatus.SUCCEEDED,
  CANCELED: InAppAgentRunStatus.CANCELLED,
  FAILED: InAppAgentRunStatus.FAILED,
  TIMED_OUT: InAppAgentRunStatus.FAILED,
} as const satisfies Partial<
  Record<HaloAutomationRunStatus, InAppAgentRunStatus>
>;

export async function cancelHaloAutomationRuns(
  tx: Prisma.TransactionClient,
  projectId: string,
  automationId: string,
  finishedAt: Date,
  reason: HaloAutomationRunReason | null,
) {
  const where: Prisma.HaloAutomationRunWhereInput = {
    automationId,
    automation: { projectId },
    OR: [
      { status: { in: ["RESERVED", "RUNNING"] } },
      { status: "QUEUED", scheduledAt: null },
    ],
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
      reason: HaloAutomationRunReason | null;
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
    data: { status: transition.data.status, reason: transition.data.reason },
  });
}
