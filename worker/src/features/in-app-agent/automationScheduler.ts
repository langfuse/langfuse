import {
  prisma,
  type HaloAutomation,
  type Prisma,
} from "@langfuse/shared/src/db";
import { randomUUID } from "node:crypto";
import {
  InAppAgentRunQueue,
  logger,
  QueueJobs,
} from "@langfuse/shared/src/server";
import {
  prepareHaloAutomationRun,
  cancelHaloAutomationRuns,
  lockHaloAutomationProject,
  reconcileHaloAutomationRuns,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import {
  HALO_AUTOMATION_SWEEP_INTERVAL_MS,
  recordHaloAutomationOccurrences,
} from "@langfuse/shared/in-app-agent/server/automationOccurrences";
import {
  HALO_AUTOMATION_HEARTBEAT_INTERVAL_MS,
  heartbeatHaloAutomationScheduler,
} from "@langfuse/shared/in-app-agent/server/automationReadiness";
import { checkHaloAutomationBudget } from "@langfuse/shared/in-app-agent/server/automationBudget";

async function deleteAutomationForDeletedProject(
  tx: Prisma.TransactionClient,
  { id, projectId }: HaloAutomation,
  now: Date,
) {
  const reason = "AUTOMATION_DELETED";
  await tx.haloAutomation.update({
    where: { id },
    data: { deletedAt: now },
  });
  await tx.haloAutomationRun.updateMany({
    where: { automationId: id, status: "QUEUED" },
    data: { status: "SKIPPED", reason, finishedAt: now },
  });
  await cancelHaloAutomationRuns(tx, projectId, id, now, reason);
}

export class HaloAutomationScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private active: Promise<void> | undefined;
  start() {
    if (this.timer) return;
    this.heartbeat();
    this.heartbeatTimer = setInterval(
      () => this.heartbeat(),
      HALO_AUTOMATION_HEARTBEAT_INTERVAL_MS,
    );
    this.timer = setInterval(
      () => this.tick(),
      HALO_AUTOMATION_SWEEP_INTERVAL_MS,
    );
  }

  stop() {
    clearInterval(this.timer);
    clearInterval(this.heartbeatTimer);
    this.timer = undefined;
    this.heartbeatTimer = undefined;
  }

  private heartbeat() {
    heartbeatHaloAutomationScheduler().catch((error) => {
      logger.warn("Halo automation scheduler heartbeat failed", { error });
    });
  }

  async drain(timeoutMs: number) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.active ?? Promise.resolve(),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  private tick() {
    if (this.active) return;
    this.active = this.sweep()
      .then(() => this.dispatch())
      .catch((error) => {
        logger.error("Halo automation scheduler failed", { error });
      })
      .finally(() => {
        this.active = undefined;
      });
  }

  private async dispatch() {
    const queue = InAppAgentRunQueue.getInstance();
    if (!queue) return;
    let cursor: string | undefined;
    while (this.timer) {
      const runs = await prisma.haloAutomationRun.findMany({
        where: {
          status: { in: ["QUEUED", "RESERVED"] },
          automation: { deletedAt: null },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          scheduledAt: true,
          agentRunId: true,
          automation: { select: { projectId: true } },
        },
        cursor: cursor ? { id: cursor } : undefined,
        skip: cursor ? 1 : 0,
        take: 32,
      });
      if (runs.length === 0) return;
      cursor = runs.at(-1)?.id;
      for (const { id, scheduledAt, agentRunId, automation } of runs) {
        if (!this.timer) return;
        const { projectId } = automation;
        const prepared =
          agentRunId ||
          (await prisma.$transaction(async (tx) => {
            const reason = await checkHaloAutomationBudget(
              tx,
              projectId,
              new Date(),
            );
            if (reason) {
              await tx.haloAutomationRun.updateMany({
                where: {
                  id,
                  agentRunId: null,
                  status: { in: ["QUEUED", "RESERVED"] },
                },
                data: scheduledAt
                  ? { reason }
                  : { reason, status: "SKIPPED", finishedAt: new Date() },
              });
              return false;
            }
            return prepareHaloAutomationRun(tx, projectId, id);
          }));
        if (!prepared) continue;
        const runId = agentRunId ?? id;
        try {
          await queue.add(
            QueueJobs.InAppAgentRunJob,
            {
              timestamp: new Date(),
              id: randomUUID(),
              name: QueueJobs.InAppAgentRunJob,
              payload: { projectId, runId },
            },
            { jobId: runId },
          );
        } catch (error) {
          logger.error("Failed to enqueue Halo automation run", {
            projectId,
            runId,
            error,
          });
        }
      }
    }
  }

  private async sweep() {
    const through = new Date();
    const batchSize = 100;
    let projectCursor: string | undefined;
    while (this.timer) {
      const projects = await prisma.haloAutomation.findMany({
        where: { projectId: { gt: projectCursor } },
        distinct: ["projectId"],
        orderBy: { projectId: "asc" },
        select: { projectId: true },
        take: batchSize,
      });
      if (projects.length === 0) break;
      projectCursor = projects.at(-1)?.projectId;
      for (const { projectId } of projects) {
        if (!this.timer) return;
        try {
          await prisma.$transaction((tx) =>
            reconcileHaloAutomationRuns(tx, projectId, through),
          );
        } catch (error) {
          logger.error("Failed to reconcile Halo automation project", {
            projectId,
            error,
          });
        }
      }
    }
    let cursor: string | undefined;
    while (this.timer) {
      const automations = await prisma.haloAutomation.findMany({
        where: { deletedAt: null, id: { gt: cursor } },
        orderBy: { id: "asc" },
        select: { id: true, projectId: true },
        take: batchSize,
      });
      if (automations.length === 0) break;
      cursor = automations.at(-1)?.id;
      for (const { id, projectId } of automations) {
        if (!this.timer) return;
        try {
          await this.sweepAutomation(id, projectId, through);
        } catch (error) {
          logger.error("Failed to evaluate Halo automation", {
            automationId: id,
            error,
          });
        }
      }
    }
  }

  private sweepAutomation(id: string, projectId: string, through: Date) {
    return prisma.$transaction(async (tx) => {
      await lockHaloAutomationProject(tx, projectId);
      const automation = await tx.haloAutomation.findFirst({
        where: { id, deletedAt: null },
        include: {
          triggers: { select: { type: true, cron: true, timeZone: true } },
          project: { select: { deletedAt: true } },
        },
      });
      if (!automation) return;

      if (automation.project.deletedAt) {
        return deleteAutomationForDeletedProject(tx, automation, through);
      }

      await recordHaloAutomationOccurrences(tx, automation, through);
    });
  }
}
