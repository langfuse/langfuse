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
import { checkHaloAutomationBudget } from "@langfuse/shared/in-app-agent/server/automationBudget";
import {
  haloAutomationCapacity,
  cancelHaloAutomationRuns,
  lockHaloAutomationProject,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { ProjectAuthedContext } from "@/src/server/api/trpc";
import { assertUnreachable } from "@langfuse/shared";
import {
  InAppAgentRunErrorCode,
  InAppAgentRunStatus,
} from "@langfuse/shared/in-app-agent";

const DEFAULT_MAX_DURATION_SECONDS = 600;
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
        creatorId: true,
        name: true,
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
  return automations.map(({ creatorId, ...automation }) => ({
    ...automation,
    isOwner: creatorId === userId,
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
    triggers: string[];
    timeZone: string;
  },
) {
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
        creatorId: session.user.id,
        evaluatedThrough: new Date(),
        maxDurationSeconds: DEFAULT_MAX_DURATION_SECONDS,
      },
    });
    await auditLog(
      {
        session,
        resourceType: "automation",
        resourceId: created.id,
        action: "create",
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
  if (!agentRun) {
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
    where: { automationId: automation.id, status: "QUEUED" },
    data: {
      status: "SKIPPED",
      reason: deleted ? "AUTOMATION_DELETED" : "AUTOMATION_PAUSED",
      finishedAt: now,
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

const capacityConflicts = {
  PREVIOUS_RUN_STILL_ACTIVE: "An automation run is already active.",
  PROJECT_CONCURRENCY_LIMIT: "The project concurrency limit has been reached.",
};

async function reserveManualRun(
  tx: Prisma.TransactionClient,
  automation: HaloAutomation,
  userId: string,
) {
  const reason = await haloAutomationCapacity(
    tx,
    automation.projectId,
    automation.id,
  );
  if (reason) {
    throw new TRPCError({
      code: "CONFLICT",
      message: capacityConflicts[reason],
    });
  }
  return tx.haloAutomationRun.create({
    data: {
      automationId: automation.id,
      triggeredByUserId: userId,
      instruction: automation.instruction,
      requestedDurationSeconds: automation.maxDurationSeconds,
      status: "RESERVED",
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
    return runAutomationAction(
      tx,
      session,
      automation,
      input.action,
      new Date(),
    );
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
    data: { pausedAt: null, evaluatedThrough: now },
  });
}

async function deleteAutomation(
  tx: Prisma.TransactionClient,
  session: AutomationSession,
  automation: Parameters<typeof stopSchedule>[1],
  now: Date,
) {
  await stopSchedule(tx, automation, now, "delete");
  await auditLog(
    {
      session,
      resourceType: "automation",
      resourceId: automation.id,
      action: "delete",
    },
    tx,
  );
}

function runAutomationAction(
  tx: Prisma.TransactionClient,
  session: AutomationSession,
  automation: Awaited<ReturnType<typeof loadActiveAutomation>>,
  action: z.infer<typeof haloAutomationActionSchema>,
  now: Date,
) {
  if (action === "pause") {
    return stopSchedule(tx, automation, now, action);
  }
  if (action === "delete") {
    return deleteAutomation(tx, session, automation, now);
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
  // The worker rechecks under the org lock immediately before claiming.
  const reason = await checkHaloAutomationBudget(
    tx,
    automation.projectId,
    new Date(),
    { lock: false },
  );
  if (reason === "PROJECT_UNAVAILABLE") {
    throw notFound();
  }
  if (reason) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message:
        reason === "ORG_DAILY_BUDGET_EXHAUSTED"
          ? "The organization daily Halo automation run limit has been reached."
          : "The organization Halo automation concurrency limit has been reached.",
    });
  }
  return reserveManualRun(tx, automation, session.user.id);
}

export async function getHaloAutomationHistory(
  prisma: PrismaClient,
  session: AutomationSession,
  input: { projectId: string; automationId: string; cursor?: string },
) {
  const where = { ...projectAutomation(input), creatorId: session.user.id };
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
      triggeredByUserId: true,
      intendedLocalTime: true,
      timeZone: true,
      startedAt: true,
      finishedAt: true,
      status: true,
      reason: true,
      effectiveDurationSeconds: true,
      conversationId: true,
      agentRun: {
        select: {
          status: true,
          errorCode: true,
          claimedAt: true,
          finishedAt: true,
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
  const conversations = await prisma.inAppAgentConversation.findMany({
    where: {
      id: { in: page.flatMap((run) => run.conversationId ?? []) },
      projectId: input.projectId,
      deletedAt: null,
    },
    select: { id: true },
  });
  const available = new Set(conversations.map(({ id }) => id));
  const runs = page.map(({ agentRun, ...run }) => ({
    ...run,
    status: executionStatus(agentRun, run.status),
    startedAt: agentRun?.claimedAt ?? run.startedAt,
    finishedAt: agentRun?.finishedAt ?? run.finishedAt,
    reason:
      agentRun?.errorCode === InAppAgentRunErrorCode.WORKER_LOST
        ? "WORKER_LOST"
        : run.reason,
    conversationId:
      run.conversationId && available.has(run.conversationId)
        ? run.conversationId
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
      automation: { ...projectAutomation(input), creatorId: session.user.id },
    },
    select: {
      conversationId: true,
      status: true,
      agentRun: { select: { status: true, errorCode: true } },
    },
  });
  if (!run?.conversationId) {
    throw notFound();
  }
  const conversation = await prisma.inAppAgentConversation.findFirst({
    where: {
      id: run.conversationId,
      projectId: input.projectId,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!conversation) {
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
  triggers: string[];
  timeZone: string;
};

async function loadActiveAutomation(
  tx: Prisma.TransactionClient,
  input: { projectId: string; automationId: string },
  userId: string,
) {
  const automation = await tx.haloAutomation.findFirst({
    where: { ...projectAutomation(input), creatorId: userId, deletedAt: null },
    include: {
      triggers: { select: { type: true, cron: true, timeZone: true } },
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
  });
}

function automationChanged() {
  return new TRPCError({
    code: "CONFLICT",
    message: "The automation changed. Reload and try again.",
  });
}

async function updateAutomationConfig(
  tx: Prisma.TransactionClient,
  automation: Awaited<ReturnType<typeof loadActiveAutomation>>,
  input: AutomationUpdate,
) {
  const now = new Date();
  if (
    !automation.pausedAt &&
    !(await recordHaloAutomationOccurrences(tx, automation, now))
  ) {
    throw automationChanged();
  }
  const result = await tx.haloAutomation.updateMany({
    where: {
      ...projectAutomation(input),
      deletedAt: null,
      updatedAt: automation.pausedAt ? automation.updatedAt : undefined,
    },
    data: {
      name: input.name,
      instruction: input.instruction,
      evaluatedThrough: now,
    },
  });
  if (result.count === 0) {
    throw automationChanged();
  }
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
