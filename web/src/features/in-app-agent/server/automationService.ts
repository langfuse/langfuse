import { getConversationMessages } from "@langfuse/shared/in-app-agent/server/persistence";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  type HaloAutomation,
  type Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { recordHaloAutomationOccurrences } from "@langfuse/shared/in-app-agent/server/automationOccurrences";
import { isHaloAutomationSchedulerReady } from "@langfuse/shared/in-app-agent/server/automationReadiness";
import {
  cancelHaloAutomationRuns,
  HALO_AUTOMATION_PROJECT_CONCURRENCY,
  lockHaloAutomationProject,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import type { ProjectAuthedContext } from "@/src/server/api/trpc";
import { assertUnreachable } from "@langfuse/shared";
import {
  getInAppAgentMcpToolRequiredScopes,
  type InAppAgentLangfuseMcpToolName,
  InAppAgentRunErrorCode,
  InAppAgentRunStatus,
} from "@langfuse/shared/in-app-agent";

type AutomationSession = ProjectAuthedContext["session"];

export const scheduleTriggers = {
  where: { type: "SCHEDULE" },
  orderBy: { position: "asc" },
  select: { cron: true, timeZone: true },
} as const;

async function assertOrganizationAiEnabled(
  tx: Prisma.TransactionClient,
  projectId: string,
) {
  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: { organization: { select: { aiFeaturesEnabled: true } } },
  });
  if (!project?.organization.aiFeaturesEnabled) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "In-app agent is not enabled for this organization",
    });
  }
}

function assertApprovedToolsAuthorized(
  session: AutomationSession,
  projectId: string,
  approvedTools: readonly InAppAgentLangfuseMcpToolName[],
) {
  const unauthorized = approvedTools.filter((toolName) =>
    getInAppAgentMcpToolRequiredScopes(toolName).some(
      (scope) => !hasProjectAccess({ session, projectId, scope }),
    ),
  );
  if (unauthorized.length > 0) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `You do not have permission to pre-approve: ${unauthorized.join(", ")}.`,
    });
  }
}

export async function listHaloAutomations(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
) {
  const now = Date.now();
  const countRuns = (days: number) =>
    prisma.haloAutomationRun.groupBy({
      by: ["automationId"],
      where: {
        automation: { projectId },
        createdAt: { gte: new Date(now - days * 86_400_000) },
      },
      _count: { _all: true },
    });
  const [automations, counts7d, counts30d] = await Promise.all([
    prisma.haloAutomation.findMany({
      where: { projectId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        createdByUserId: true,
        name: true,
        approvedTools: true,
        pausedAt: true,
        deletedAt: true,
        triggers: scheduleTriggers,
        runs: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { status: true, reason: true },
        },
      },
    }),
    countRuns(7),
    countRuns(30),
  ]);
  const runs7d = new Map(
    counts7d.map((row) => [row.automationId, row._count._all]),
  );
  const runs30d = new Map(
    counts30d.map((row) => [row.automationId, row._count._all]),
  );
  return automations.map(({ createdByUserId, ...automation }) => ({
    ...automation,
    isOwner: createdByUserId === userId,
    triggers: automation.triggers.map(({ cron }) => cron),
    timeZone: automation.triggers[0]?.timeZone ?? "UTC",
    runCount7d: runs7d.get(automation.id) ?? 0,
    runCount30d: runs30d.get(automation.id) ?? 0,
  }));
}

export async function createHaloAutomation(
  prisma: PrismaClient,
  session: AutomationSession,
  input: {
    projectId: string;
    name: string;
    instruction: string;
    approvedTools: InAppAgentLangfuseMcpToolName[];
    triggers: string[];
    timeZone: string;
  },
) {
  assertApprovedToolsAuthorized(session, input.projectId, input.approvedTools);
  const { triggers, timeZone, ...config } = input;
  const automation = await prisma.$transaction(async (tx) => {
    await assertOrganizationAiEnabled(tx, input.projectId);
    const created = await tx.haloAutomation.create({
      data: {
        ...config,
        triggers: {
          create: triggers.map((cron, position) => ({
            type: "SCHEDULE",
            cron,
            timeZone,
            position,
          })),
        },
        createdByUserId: session.user.id,
        scheduleCursor: new Date(),
      },
    });
    await auditLog(
      {
        session,
        resourceType: "automation",
        resourceId: created.id,
        action: "create",
        after: {
          name: input.name,
          instruction: input.instruction,
          approvedTools: input.approvedTools,
          triggers: triggers.map((cron) => ({ cron, timeZone })),
        },
      },
      tx,
    );
    return created;
  });
  return { ...automation, triggers, timeZone };
}

function executionStatus(
  agentRun: { status: string | null; errorCode: string | null } | null,
  fallback: string,
) {
  if (!agentRun || fallback === "SKIPPED" || fallback === "CANCELED") {
    return fallback;
  }
  if (
    agentRun.status === InAppAgentRunStatus.QUEUED &&
    fallback === "RESERVED"
  ) {
    return fallback;
  }
  if (agentRun.status === InAppAgentRunStatus.CANCELLED) {
    return "CANCELED";
  }
  if (
    agentRun.status === InAppAgentRunStatus.FAILED &&
    agentRun.errorCode === InAppAgentRunErrorCode.RUN_TIMEOUT
  ) {
    return "TIMED_OUT";
  }
  return agentRun.status ?? fallback;
}

export const haloAutomationActionSchema = z.enum([
  "pause",
  "resume",
  "delete",
  "cancel",
  "runNow",
]);

function projectAutomation({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  return { id: automationId, projectId };
}

function notFound() {
  return new TRPCError({ code: "NOT_FOUND", message: "Automation not found." });
}

async function stopSchedule(
  tx: Prisma.TransactionClient,
  automation: Parameters<typeof recordHaloAutomationOccurrences>[1],
  now: Date,
  action: "pause" | "delete",
) {
  if (!automation.pausedAt) {
    await recordHaloAutomationOccurrences(tx, automation, now);
  }
  const deleted = action === "delete";
  await tx.haloAutomation.update({
    where: { id: automation.id },
    data: deleted ? { deletedAt: now } : { pausedAt: now },
  });
  await tx.haloAutomationRun.updateMany({
    where: {
      automationId: automation.id,
      status: { in: ["QUEUED", "RESERVED"] },
      ...(deleted ? {} : { scheduledAt: { not: null } }),
    },
    data: {
      status: "SKIPPED",
      reason: deleted ? "AUTOMATION_DELETED" : "AUTOMATION_PAUSED",
    },
  });
  if (deleted) {
    await cancelHaloAutomationRuns(
      tx,
      automation.projectId,
      automation.id,
      now,
      "AUTOMATION_DELETED",
    );
  }
}

function queueManualRun(
  tx: Prisma.TransactionClient,
  automation: HaloAutomation,
  userId: string,
) {
  return tx.haloAutomationRun.create({
    data: {
      automationId: automation.id,
      manuallyTriggeredByUserId: userId,
      instruction: automation.instruction,
      approvedTools: automation.approvedTools,
      status: "QUEUED",
    },
    select: { id: true },
  });
}

export function applyHaloAutomationAction(
  prisma: PrismaClient,
  session: AutomationSession,
  input: {
    projectId: string;
    automationId: string;
    action: z.infer<typeof haloAutomationActionSchema>;
  },
) {
  return prisma.$transaction(async (tx) => {
    await lockHaloAutomationProject(tx, input.projectId);
    const automation = await loadActiveAutomation(tx, input, session.user.id);
    const result = await runAutomationAction(
      tx,
      session,
      automation,
      input.action,
      new Date(),
    );
    await auditLog(
      {
        session,
        resourceType: "automation",
        resourceId: automation.id,
        action: input.action,
        after: result ? { runId: result.id } : undefined,
      },
      tx,
    );
    return result;
  });
}

async function resumeAutomation(
  tx: Prisma.TransactionClient,
  automation: HaloAutomation,
  now: Date,
) {
  if (!automation.pausedAt) {
    return;
  }
  await tx.haloAutomation.update({
    where: { id: automation.id },
    data: { pausedAt: null, scheduleCursor: now },
  });
}

function runAutomationAction(
  tx: Prisma.TransactionClient,
  session: AutomationSession,
  automation: Awaited<ReturnType<typeof loadActiveAutomation>>,
  action: z.infer<typeof haloAutomationActionSchema>,
  now: Date,
) {
  if (action === "pause" || action === "delete") {
    return stopSchedule(tx, automation, now, action);
  }
  if (action === "cancel") {
    return cancelHaloAutomationRuns(
      tx,
      automation.projectId,
      automation.id,
      now,
      null,
    );
  }
  if (action === "runNow") {
    return startManualRun(tx, session, automation);
  }
  if (action === "resume") {
    return resumeAutomation(tx, automation, now);
  }
  return assertUnreachable(action);
}

async function startManualRun(
  tx: Prisma.TransactionClient,
  session: AutomationSession,
  automation: HaloAutomation,
) {
  await assertOrganizationAiEnabled(tx, automation.projectId);
  if (!(await isHaloAutomationSchedulerReady())) {
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "The Halo automation scheduler is unavailable. Try again later.",
    });
  }
  // The lifecycle transaction holds the project lock through occurrence creation.
  const pendingRuns = await tx.haloAutomationRun.findMany({
    where: {
      automation: { projectId: automation.projectId, deletedAt: null },
      scheduledAt: null,
      status: { in: ["QUEUED", "RESERVED"] },
    },
    select: { automationId: true },
    take: HALO_AUTOMATION_PROJECT_CONCURRENCY,
  });
  if (pendingRuns.some(({ automationId }) => automationId === automation.id)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "A manual run is already waiting for this automation.",
    });
  }
  if (pendingRuns.length >= HALO_AUTOMATION_PROJECT_CONCURRENCY) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message:
        "Too many manual runs are waiting in this project. Try again later.",
    });
  }
  return queueManualRun(tx, automation, session.user.id);
}

export async function getHaloAutomationHistory(
  prisma: PrismaClient,
  session: AutomationSession,
  input: { projectId: string; automationId: string; cursor?: string },
) {
  const where = {
    ...projectAutomation(input),
    createdByUserId: session.user.id,
  };
  const automation = await prisma.haloAutomation.findFirst({ where });
  if (!automation) {
    throw notFound();
  }
  if (input.cursor) {
    const cursor = await prisma.haloAutomationRun.findFirst({
      where: { id: input.cursor, automation: where },
      select: { id: true },
    });
    if (!cursor) {
      throw notFound();
    }
  }
  const rows = await prisma.haloAutomationRun.findMany({
    select: {
      id: true,
      occurrenceKey: true,
      manuallyTriggeredByUserId: true,
      scheduledAt: true,
      approvedTools: true,
      status: true,
      reason: true,
      agentRun: {
        select: {
          status: true,
          errorCode: true,
          claimedAt: true,
          finishedAt: true,
          conversation: {
            select: { id: true, projectId: true, deletedAt: true },
          },
        },
      },
    },
    where: { automation: where },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    cursor: input.cursor ? { id: input.cursor } : undefined,
    skip: input.cursor ? 1 : 0,
    take: 51,
  });
  const page = rows.slice(0, 50);
  const runs = page.map(({ agentRun, ...run }) => ({
    ...run,
    status: executionStatus(agentRun, run.status),
    startedAt: agentRun?.claimedAt ?? null,
    finishedAt: agentRun?.finishedAt ?? null,
    reason:
      agentRun?.errorCode === InAppAgentRunErrorCode.WORKER_LOST
        ? "WORKER_LOST"
        : run.reason,
    conversationId:
      agentRun?.claimedAt &&
      agentRun.conversation.projectId === input.projectId &&
      !agentRun.conversation.deletedAt
        ? agentRun.conversation.id
        : null,
  }));
  return {
    runs,
    nextCursor: rows.length > 50 ? runs.at(-1)?.id : undefined,
  };
}

export async function getHaloAutomationTranscript(
  prisma: PrismaClient,
  session: AutomationSession,
  input: { projectId: string; automationId: string; runId: string },
) {
  const run = await prisma.haloAutomationRun.findFirst({
    where: {
      id: input.runId,
      automation: {
        ...projectAutomation(input),
        createdByUserId: session.user.id,
      },
    },
    select: {
      status: true,
      agentRun: {
        select: {
          status: true,
          errorCode: true,
          claimedAt: true,
          conversation: {
            select: { id: true, projectId: true, deletedAt: true },
          },
        },
      },
    },
  });
  const conversation = run?.agentRun?.conversation;
  if (
    !run?.agentRun?.claimedAt ||
    !conversation ||
    conversation.projectId !== input.projectId ||
    conversation.deletedAt
  ) {
    throw notFound();
  }
  // Read events after the status so a terminal response includes all persisted output.
  const messages = await getConversationMessages({
    prisma: prisma,
    projectId: input.projectId,
    conversationId: conversation.id,
  });
  return {
    messages,
    isRunning: executionStatus(run.agentRun, run.status) === "RUNNING",
  };
}

type AutomationUpdate = Pick<
  HaloAutomation,
  "projectId" | "instruction" | "name"
> & {
  automationId: string;
  approvedTools: InAppAgentLangfuseMcpToolName[];
  triggers: string[];
  timeZone: string;
};

async function loadActiveAutomation(
  tx: Prisma.TransactionClient,
  input: { projectId: string; automationId: string },
  userId: string,
) {
  const automation = await tx.haloAutomation.findFirst({
    where: {
      ...projectAutomation(input),
      createdByUserId: userId,
      deletedAt: null,
    },
    include: {
      triggers: {
        orderBy: { position: "asc" },
        select: { type: true, cron: true, timeZone: true },
      },
    },
  });
  if (!automation) {
    throw notFound();
  }
  return automation;
}

export function saveHaloAutomation(
  prisma: PrismaClient,
  session: AutomationSession,
  input: AutomationUpdate,
) {
  assertApprovedToolsAuthorized(session, input.projectId, input.approvedTools);
  return prisma.$transaction(async (tx) => {
    await lockHaloAutomationProject(tx, input.projectId);
    const automation = await loadActiveAutomation(tx, input, session.user.id);
    await updateAutomationConfig(tx, automation, input);
    await replaceScheduleTriggers(
      tx,
      input.automationId,
      input.triggers,
      input.timeZone,
    );
    await auditLog(
      {
        session,
        resourceType: "automation",
        resourceId: automation.id,
        action: "update",
        before: {
          name: automation.name,
          instruction: automation.instruction,
          approvedTools: automation.approvedTools,
          triggers: automation.triggers
            .filter(({ type }) => type === "SCHEDULE")
            .map(({ cron, timeZone }) => ({ cron, timeZone })),
        },
        after: {
          name: input.name,
          instruction: input.instruction,
          approvedTools: input.approvedTools,
          triggers: input.triggers.map((cron) => ({
            cron,
            timeZone: input.timeZone,
          })),
        },
      },
      tx,
    );
  });
}

async function updateAutomationConfig(
  tx: Prisma.TransactionClient,
  automation: Awaited<ReturnType<typeof loadActiveAutomation>>,
  input: AutomationUpdate,
) {
  const now = new Date();
  if (!automation.pausedAt) {
    await recordHaloAutomationOccurrences(tx, automation, now);
  }
  await tx.haloAutomation.update({
    where: { id: automation.id },
    data: {
      name: input.name,
      instruction: input.instruction,
      approvedTools: input.approvedTools,
      scheduleCursor:
        now > automation.scheduleCursor ? now : automation.scheduleCursor,
    },
  });
}

async function replaceScheduleTriggers(
  tx: Prisma.TransactionClient,
  automationId: string,
  triggers: string[],
  timeZone: string,
) {
  await tx.haloAutomationTrigger.deleteMany({
    where: { automationId, type: "SCHEDULE" },
  });
  await tx.haloAutomationTrigger.createMany({
    data: triggers.map((cron, position) => ({
      automationId,
      type: "SCHEDULE",
      cron,
      timeZone,
      position,
    })),
  });
}
