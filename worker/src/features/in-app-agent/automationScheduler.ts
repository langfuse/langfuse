import {
  prisma,
  type HaloAutomation,
  type Prisma,
} from "@langfuse/shared/src/db";
import { hasInternalAccess } from "@langfuse/shared";
import {
  logger,
  userHasEffectiveProjectRead,
} from "@langfuse/shared/src/server";
import {
  claimHaloAutomationRun,
  cancelHaloAutomationRuns,
  lockHaloAutomationProject,
  reconcileHaloAutomationRuns,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import {
  HALO_AUTOMATION_SWEEP_INTERVAL_MS,
  recordHaloAutomationOccurrences,
} from "@langfuse/shared/in-app-agent/server/automationOccurrences";
import { IN_APP_AGENT_RUN_MAX_DURATION_MS } from "@langfuse/shared/in-app-agent/server/tunables";
import { executeHaloAutomation } from "./executeHaloAutomation";
import { env } from "../../env";

const isExperimentalFeaturesEnabled =
  env.LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES === "true";

async function stopIneligibleAutomation(
  tx: Prisma.TransactionClient,
  { id, projectId, pausedAt }: HaloAutomation,
  now: Date,
  action: "delete" | "pause",
) {
  const isDeleted = action === "delete";
  const reason = isDeleted ? "AUTOMATION_DELETED" : "AUTOMATION_PAUSED";
  if (isDeleted || !pausedAt) {
    await tx.haloAutomation.update({
      where: { id },
      data: isDeleted ? { deletedAt: now } : { pausedAt: now },
    });
  }
  await tx.haloAutomationRun.updateMany({
    where: { automationId: id, status: "QUEUED" },
    data: { status: "SKIPPED", reason, finishedAt: now },
  });
  await cancelHaloAutomationRuns(tx, projectId, id, now, reason);
}

export class HaloAutomationScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private active: Promise<void> | undefined;
  private executions = new Map<string, Promise<void>>();

  start() {
    if (this.timer) return;
    this.timer = setInterval(
      () => this.tick(),
      HALO_AUTOMATION_SWEEP_INTERVAL_MS,
    );
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  async drain() {
    await this.active;
    await Promise.all(this.executions.values());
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
    const activeIds = [...this.executions.keys()];
    let cursor: string | undefined;
    while (this.timer && this.executions.size < 16) {
      const runs = await prisma.haloAutomationRun.findMany({
        where: {
          status: { in: ["QUEUED", "RESERVED"] },
          automation: { deletedAt: null },
          id: { notIn: activeIds },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, automation: { select: { projectId: true } } },
        cursor: cursor ? { id: cursor } : undefined,
        skip: cursor ? 1 : 0,
        take: 32,
      });
      if (runs.length === 0) return;
      cursor = runs.at(-1)?.id;
      for (const { id, automation } of runs) {
        if (!this.timer || this.executions.size >= 16) return;
        await prisma.haloAutomationRun.updateMany({
          where: {
            id,
            status: { in: ["QUEUED", "RESERVED"] },
            dispatchedAt: null,
          },
          data: { dispatchedAt: new Date() },
        });
        const claimed = await prisma.$transaction((tx) =>
          claimHaloAutomationRun(
            tx,
            automation.projectId,
            id,
            IN_APP_AGENT_RUN_MAX_DURATION_MS / 1_000,
            isExperimentalFeaturesEnabled,
          ),
        );
        if (!claimed) continue;
        const execution = executeHaloAutomation(claimed)
          .catch((error) => {
            logger.error("Halo automation dispatch failed", {
              runId: id,
              error,
            });
          })
          .finally(() => {
            this.executions.delete(id);
          });
        this.executions.set(id, execution);
      }
    }
  }

  private async sweep() {
    const through = new Date();
    const batchSize = 100;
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
          creator: { select: { email: true } },
          project: { select: { orgId: true, deletedAt: true } },
        },
      });
      if (!automation) return;

      const { creatorId, project } = automation;
      const creatorHasAccess =
        creatorId !== null &&
        !project.deletedAt &&
        (await userHasEffectiveProjectRead(
          tx,
          creatorId,
          projectId,
          project.orgId,
        ));
      if (!creatorHasAccess) {
        return stopIneligibleAutomation(tx, automation, through, "delete");
      }

      if (
        !hasInternalAccess({
          email: automation.creator?.email,
          isExperimentalFeaturesEnabled,
        })
      ) {
        return stopIneligibleAutomation(tx, automation, through, "pause");
      }

      await recordHaloAutomationOccurrences(tx, automation, through);
      await reconcileHaloAutomationRuns(tx, projectId, through);
    });
  }
}
