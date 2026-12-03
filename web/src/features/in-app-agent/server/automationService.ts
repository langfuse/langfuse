import { getConversationMessages } from "@langfuse/shared/in-app-agent/server/persistence";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  type HaloAutomation,
  type Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { recordHaloAutomationOccurrences } from "@langfuse/shared/in-app-agent/server/automationOccurrences";
import {
  haloAutomationCapacity,
  cancelHaloAutomationRuns,
  lockHaloAutomationProject,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { haloAutomationCapabilitySchema } from "@langfuse/shared/in-app-agent/server/mcpPolicy";

import { assertUnreachable } from "@langfuse/shared";
import type { Session } from "next-auth";

export const haloAutomationActionSchema = z.enum([
  "pause",
  "resume",
  "delete",
  "cancel",
  "runNow",
]);

function ownedAutomation(
  { projectId, automationId }: { projectId: string; automationId: string },
  creatorId: string,
) {
  return { id: automationId, projectId, creatorId };
}

function notFound() {
  return new TRPCError({ code: "NOT_FOUND", message: "Automation not found." });
}

async function stopSchedule(
  tx: Prisma.TransactionClient,
  automation: HaloAutomation,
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
  if (reason)
    throw new TRPCError({
      code: "CONFLICT",
      message: capacityConflicts[reason],
    });
  return tx.haloAutomationRun.create({
    data: {
      automationId: automation.id,
      triggeredByUserId: userId,
      instruction: automation.instruction,
      capabilities: automation.capabilities,
      requestedDurationSeconds: automation.maxDurationSeconds,
      status: "RESERVED",
    },
    select: { id: true },
  });
}

export function validateCapabilities(
  session: Parameters<typeof hasProjectAccess>[0]["session"],
  {
    projectId,
    capabilities,
  }: {
    projectId: string;
    capabilities: z.infer<typeof haloAutomationCapabilitySchema>[];
  },
) {
  const missing = capabilities.filter(
    (scope) => !hasProjectAccess({ session, scope, projectId }),
  );
  if (missing.length > 0) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `You no longer hold these capabilities: ${missing.join(", ")}`,
    });
  }
}

function validateSavedCapabilities(
  session: Parameters<typeof hasProjectAccess>[0]["session"],
  automation: HaloAutomation,
) {
  const parsed = z
    .array(haloAutomationCapabilitySchema)
    .safeParse(automation.capabilities);
  if (!parsed.success) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Update the automation's unsupported capabilities before running it.",
    });
  }
  validateCapabilities(session, {
    projectId: automation.projectId,
    capabilities: parsed.data,
  });
}

export function applyHaloAutomationAction(
  prisma: PrismaClient,
  session: Session & { user: NonNullable<Session["user"]> },
  input: {
    projectId: string;
    automationId: string;
    action: z.infer<typeof haloAutomationActionSchema>;
  },
) {
  const where = {
    ...ownedAutomation(input, session.user.id),
    deletedAt: null,
  };
  return prisma.$transaction(async (tx) => {
    await lockHaloAutomationProject(tx, input.projectId);
    const automation = await tx.haloAutomation.findFirst({ where });
    if (!automation) throw notFound();
    const now = new Date();
    const { action } = input;
    if (action === "pause" || action === "delete") {
      return stopSchedule(tx, automation, now, action);
    }
    if (action === "cancel") {
      return cancelHaloAutomationRuns(
        tx,
        input.projectId,
        automation.id,
        now,
        null,
      );
    }
    if (action === "runNow") {
      validateSavedCapabilities(session, automation);
      return reserveManualRun(tx, automation, session.user.id);
    }
    if (action === "resume") {
      validateSavedCapabilities(session, automation);
      if (!automation.pausedAt) return;
      await tx.haloAutomation.update({
        where: { id: automation.id },
        data: { pausedAt: null, evaluatedThrough: now },
      });
      return;
    }
    return assertUnreachable(action);
  });
}

export async function getHaloAutomationHistory(
  prisma: PrismaClient,
  userId: string,
  input: { projectId: string; automationId: string; cursor?: string },
) {
  const where = ownedAutomation(input, userId);
  const automation = await prisma.haloAutomation.findFirst({ where });
  if (!automation) throw notFound();
  if (input.cursor) {
    const cursor = await prisma.haloAutomationRun.findFirst({
      where: { id: input.cursor, automation: where },
      select: { id: true },
    });
    if (!cursor) throw notFound();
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
      createdByUserId: userId,
      deletedAt: null,
    },
    select: { id: true },
  });
  const available = new Set(conversations.map(({ id }) => id));
  const runs = page.map((run) => ({
    ...run,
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
  userId: string,
  input: { projectId: string; automationId: string; runId: string },
) {
  const run = await prisma.haloAutomationRun.findFirst({
    where: {
      id: input.runId,
      automation: ownedAutomation(input, userId),
    },
    select: { conversationId: true, status: true },
  });
  if (!run?.conversationId) throw notFound();
  const conversation = await prisma.inAppAgentConversation.findFirst({
    where: {
      id: run.conversationId,
      projectId: input.projectId,
      createdByUserId: userId,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!conversation) throw notFound();
  // Read events after the status so a terminal response includes all persisted output.
  const messages = await getConversationMessages({
    prisma: prisma,
    projectId: input.projectId,
    conversationId: conversation.id,
  });
  return { messages, isRunning: run.status === "RUNNING" };
}

export function saveHaloAutomation(
  prisma: PrismaClient,
  userId: string,
  input: Pick<
    HaloAutomation,
    "projectId" | "triggers" | "timeZone" | "instruction" | "name"
  > & { automationId: string; capabilities?: HaloAutomation["capabilities"] },
) {
  const { projectId, automationId, capabilities, ...config } = input;
  const where = {
    ...ownedAutomation({ projectId, automationId }, userId),
    deletedAt: null,
  };
  return prisma.$transaction(async (tx) => {
    await lockHaloAutomationProject(tx, projectId);
    const automation = await tx.haloAutomation.findFirst({ where });
    if (!automation) throw notFound();
    const now = new Date();
    if (
      !automation.pausedAt &&
      !(await recordHaloAutomationOccurrences(tx, automation, now))
    ) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The automation changed. Reload and try again.",
      });
    }
    const result = await tx.haloAutomation.updateMany({
      where: {
        ...where,
        ...(automation.pausedAt ? { updatedAt: automation.updatedAt } : {}),
      },
      data: {
        ...config,
        ...(capabilities ? { capabilities: [...new Set(capabilities)] } : {}),
        evaluatedThrough: now,
      },
    });
    if (!result.count) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The automation changed. Reload and try again.",
      });
    }
  });
}
