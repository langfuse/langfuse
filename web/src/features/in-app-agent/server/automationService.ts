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
import type { ProjectAuthedContext } from "@/src/server/api/trpc";
import { assertUnreachable } from "@langfuse/shared";
import {
  HaloAutomationSlackDestinationConfigSchema,
  InAppAgentRunErrorCode,
  InAppAgentRunStatus,
  type HaloAutomationNotificationDestinationInput,
} from "@langfuse/shared/in-app-agent";
import {
  getViewablePrivateSlackChannelIds,
  maskPrivateSlackChannel,
} from "@langfuse/shared/src/server";
import { processSlackActionConfig } from "@/src/features/automations/server/slackHelpers";

type AutomationSession = ProjectAuthedContext["session"];

const scheduleTriggers = {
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
        createdByUserId: true,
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
  return automations.map(({ createdByUserId, ...automation }) => ({
    ...automation,
    isOwner: createdByUserId === userId,
    triggers: automation.triggers.map(({ cron }) => cron),
    timeZone: automation.triggers[0]?.timeZone ?? "UTC",
    runCount7d: runs7d.get(automation.id) ?? 0,
    runCount30d: runs30d.get(automation.id) ?? 0,
  }));
}

type ResolvedSlackDestination = {
  type: "SLACK";
  enabled: boolean;
  channelId: string;
  channelName: string;
  isPrivate: boolean;
};

async function resolveNotificationDestination(params: {
  projectId: string;
  userId: string;
  input: HaloAutomationNotificationDestinationInput | null | undefined;
  existingConfig?: unknown;
}): Promise<ResolvedSlackDestination | null | undefined> {
  if (params.input === undefined) {
    return undefined;
  }
  if (params.input === null) {
    return null;
  }

  if (params.input.type === "SLACK") {
    const existingSlack = HaloAutomationSlackDestinationConfigSchema.safeParse(
      params.existingConfig,
    );
    const validated = await processSlackActionConfig({
      actionConfig: {
        type: "SLACK",
        channelId: params.input.channelId,
        channelName: params.input.channelName,
        messageTemplate: "",
      },
      existingActionConfig: existingSlack.success
        ? {
            type: "SLACK",
            channelId: existingSlack.data.channelId,
            channelName: existingSlack.data.channelName,
            isPrivate: existingSlack.data.isPrivate,
          }
        : undefined,
      projectId: params.projectId,
      userId: params.userId,
    });
    return {
      type: "SLACK",
      enabled: params.input.enabled,
      channelId: validated.channelId,
      channelName: validated.channelName,
      isPrivate: validated.isPrivate ?? false,
    };
  }

  return assertUnreachable(params.input.type);
}

export async function getHaloAutomationDetail(
  prisma: PrismaClient,
  session: AutomationSession,
  input: { projectId: string; automationId: string },
) {
  const automation = await prisma.haloAutomation.findFirst({
    where: {
      id: input.automationId,
      projectId: input.projectId,
    },
    select: {
      id: true,
      createdByUserId: true,
      instruction: true,
      name: true,
      triggers: scheduleTriggers,
      notificationDestinations: {
        orderBy: { createdAt: "asc" },
        take: 1,
        select: {
          id: true,
          type: true,
          enabled: true,
          config: true,
        },
      },
      deletedAt: true,
      pausedAt: true,
    },
  });
  if (!automation) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }

  const firstDest = automation.notificationDestinations[0];
  let notificationDestination: {
    id: string;
    type: "SLACK";
    enabled: boolean;
    channelId: string;
    channelName: string;
    isPrivate: boolean;
  } | null = null;

  if (firstDest?.type === "SLACK") {
    const parsedConfig = HaloAutomationSlackDestinationConfigSchema.safeParse(
      firstDest.config,
    );
    if (parsedConfig.success) {
      const actionLike = {
        config: {
          type: "SLACK" as const,
          ...parsedConfig.data,
        },
      };
      const viewable = await getViewablePrivateSlackChannelIds({
        projectId: input.projectId,
        userId: session.user.id,
        actions: [actionLike],
      });
      const masked = maskPrivateSlackChannel(actionLike, viewable);
      notificationDestination = {
        id: firstDest.id,
        type: "SLACK",
        enabled: firstDest.enabled,
        channelId: masked.config.channelId,
        channelName: masked.config.channelName,
        isPrivate: masked.config.isPrivate,
      };
    }
  }

  const {
    createdByUserId,
    notificationDestinations: _destinations,
    ...detail
  } = automation;
  return {
    ...detail,
    isOwner: createdByUserId === session.user.id,
    triggers: automation.triggers.map(({ cron }) => cron),
    timeZone: automation.triggers[0]?.timeZone ?? "UTC",
    notificationDestination,
  };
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
    notificationDestination?: HaloAutomationNotificationDestinationInput | null;
  },
) {
  const { triggers, timeZone, notificationDestination, ...config } = input;
  const resolvedDestination = await resolveNotificationDestination({
    projectId: input.projectId,
    userId: session.user.id,
    input: notificationDestination,
  });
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
        ...(resolvedDestination
          ? {
              notificationDestinations: {
                create: [
                  {
                    type: resolvedDestination.type,
                    enabled: resolvedDestination.enabled,
                    config: {
                      channelId: resolvedDestination.channelId,
                      channelName: resolvedDestination.channelName,
                      isPrivate: resolvedDestination.isPrivate,
                    },
                  },
                ],
              },
            }
          : {}),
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
      status: true,
      reason: true,
      notification: {
        select: {
          status: true,
          title: true,
          deliveredAt: true,
        },
      },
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
  triggers: string[];
  timeZone: string;
  notificationDestination?: HaloAutomationNotificationDestinationInput | null;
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
      notificationDestinations: {
        orderBy: { createdAt: "asc" },
        select: { id: true, type: true, enabled: true, config: true },
      },
    },
  });
  if (!automation) {
    throw notFound();
  }
  return automation;
}

export async function saveHaloAutomation(
  prisma: PrismaClient,
  session: AutomationSession,
  input: AutomationUpdate,
) {
  const existingDest =
    input.notificationDestination !== undefined
      ? await prisma.haloAutomationNotificationDestination.findFirst({
          where: {
            automationId: input.automationId,
            automation: {
              projectId: input.projectId,
              createdByUserId: session.user.id,
              deletedAt: null,
            },
          },
          orderBy: { createdAt: "asc" },
          select: { config: true },
        })
      : null;

  const resolvedDestination = await resolveNotificationDestination({
    projectId: input.projectId,
    userId: session.user.id,
    input: input.notificationDestination,
    existingConfig: existingDest?.config,
  });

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
    if (resolvedDestination !== undefined) {
      await tx.haloAutomationNotificationDestination.deleteMany({
        where: { automationId: input.automationId },
      });
      if (resolvedDestination !== null) {
        await tx.haloAutomationNotificationDestination.create({
          data: {
            automationId: input.automationId,
            type: resolvedDestination.type,
            enabled: resolvedDestination.enabled,
            config: {
              channelId: resolvedDestination.channelId,
              channelName: resolvedDestination.channelName,
              isPrivate: resolvedDestination.isPrivate,
            },
          },
        });
      }
    }
    await auditLog(
      {
        session,
        resourceType: "automation",
        resourceId: automation.id,
        action: "update",
        before: {
          name: automation.name,
          instruction: automation.instruction,
          triggers: automation.triggers
            .filter(({ type }) => type === "SCHEDULE")
            .map(({ cron, timeZone }) => ({ cron, timeZone })),
          notificationDestinations: automation.notificationDestinations.map(
            ({ type, enabled }) => ({ type, enabled }),
          ),
        },
        after: {
          name: input.name,
          instruction: input.instruction,
          triggers: input.triggers.map((cron) => ({
            cron,
            timeZone: input.timeZone,
          })),
          ...(resolvedDestination !== undefined
            ? {
                notificationDestinations: resolvedDestination
                  ? [
                      {
                        type: resolvedDestination.type,
                        enabled: resolvedDestination.enabled,
                      },
                    ]
                  : [],
              }
            : {}),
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
