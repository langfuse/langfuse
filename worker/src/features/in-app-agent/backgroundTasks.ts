import { randomUUID } from "node:crypto";
import { MCPClient } from "@mastra/mcp";
import { prisma, Prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { deleteApiKeys } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  AgUiContextSchema,
  buildInAppAgentTaskNotification,
  IN_APP_AGENT_TASK_STATUSES,
  type AgUiContext,
  type InAppAgentTerminalTaskStatus,
} from "@langfuse/shared/in-app-agent";
import { deliverTaskNotificationInTransaction } from "@langfuse/shared/in-app-agent/server/runLifecycle";
import { z } from "zod";
import { createTemporaryMcpKey } from "./createTemporaryMcpKey";
import { resolveUserProjectAccess } from "./userProjectAccess";
import type { StartedMcpTask } from "./runtime/backgroundTasks";
import {
  IN_APP_AGENT_MCP_USER_AGENT,
  LANGFUSE_MCP_TOOLSET_NAME,
} from "./runtime/tools";

/**
 * Halo's background tasks on the worker: the record a run writes when a tool
 * call starts an MCP task, and the poller that reads each task with
 * `tasks/get` until it ends and then sends its outcome to the conversation.
 */

/** Poll at most this often, whatever the server suggests. */
const MIN_POLL_INTERVAL_MS = 5_000;
/** After a failed read, wait at most this long before reading again. */
const MAX_RETRY_DELAY_MS = 5 * 60_000;
/** Tasks without a TTL stop being polled after this long. */
const DEFAULT_TASK_TTL_MS = 7 * 24 * 60 * 60_000;
/** A claimed batch must finish polling before other workers may take it. */
const CLAIM_LEASE_MS = 2 * 60_000;
const CLAIM_BATCH_SIZE = 50;
const TICK_INTERVAL_MS = 5_000;

/** -32602, which `tasks/get` answers for a task the server does not know. */
const UNKNOWN_TASK_ERROR_CODE = -32602;

const taskApiKeyName = "In-app agent task poller";

/** Records a task a Halo run started; a retried call keeps the first record. */
export async function recordStartedInAppAgentTask(params: {
  projectId: string;
  conversationId: string;
  runId: string;
  triggeredByUserId: string;
  context: AgUiContext;
  task: StartedMcpTask;
}): Promise<void> {
  const createdAt = new Date(params.task.createdAt);
  const startedAt = Number.isNaN(createdAt.getTime()) ? new Date() : createdAt;
  const pollIntervalMs = Math.max(
    params.task.pollIntervalMs ?? MIN_POLL_INTERVAL_MS,
    MIN_POLL_INTERVAL_MS,
  );
  const ttlMs = Math.min(
    params.task.ttlMs ?? DEFAULT_TASK_TTL_MS,
    DEFAULT_TASK_TTL_MS,
  );

  await prisma.inAppAgentTask.upsert({
    where: {
      projectId_id: { projectId: params.projectId, id: params.task.taskId },
    },
    create: {
      projectId: params.projectId,
      id: params.task.taskId,
      conversationId: params.conversationId,
      runId: params.runId,
      toolName: params.task.toolName,
      triggeredByUserId: params.triggeredByUserId,
      context: params.context as unknown as Prisma.InputJsonValue,
      status: "working",
      pollIntervalMs,
      nextPollAt: new Date(Date.now() + pollIntervalMs),
      expiresAt: new Date(startedAt.getTime() + ttlMs),
    },
    update: {},
  });
}

type ClaimedTask = {
  projectId: string;
  id: string;
  conversationId: string;
  toolName: string;
  triggeredByUserId: string;
  context: unknown;
  pollIntervalMs: number;
  expiresAt: Date;
  status: string;
  notificationBody: string | null;
};

type TaskOutcome =
  | { status: "working"; statusMessage: string | null }
  | {
      status: InAppAgentTerminalTaskStatus;
      statusMessage: string | null;
      result: unknown;
      body: string;
    };

const EXPIRED_OUTCOME = {
  status: "expired",
  statusMessage: "The task stopped reporting before it finished.",
  result: null,
  body: "The task did not finish before it expired. Check the feature it ran in for its state.",
} as const satisfies Exclude<TaskOutcome, { status: "working" }>;

export class InAppAgentTaskPoller {
  private timer: ReturnType<typeof setInterval> | undefined;
  private active: Promise<void> | undefined;

  constructor(
    private readonly options: {
      mcpUrl: () => string;
      enqueueRun: (projectId: string, runId: string) => Promise<void>;
    },
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_INTERVAL_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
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
    this.active = this.pollDueTasks()
      .catch((error) => {
        logger.error("In-app agent task poller failed", { error });
      })
      .finally(() => {
        this.active = undefined;
      });
  }

  /** Polls every task that is due, one key and connection per project and user. */
  async pollDueTasks(): Promise<void> {
    const tasks = await claimDueTasks();
    const groups = new Map<string, ClaimedTask[]>();
    for (const task of tasks) {
      if (task.status !== "working") {
        await this.settle([task], () => this.deliverOutcome(task));
        continue;
      }
      if (task.expiresAt.getTime() <= Date.now()) {
        await this.settle([task], () => this.finishTask(task, EXPIRED_OUTCOME));
        continue;
      }
      const key = `${task.projectId}\u0000${task.triggeredByUserId}`;
      groups.set(key, [...(groups.get(key) ?? []), task]);
    }
    for (const group of groups.values()) {
      await this.settle(group, () => this.pollGroup(group));
    }
  }

  /**
   * Runs one unit of polling so that its failure leaves the rest of the batch
   * polled; its tasks are retried after a backoff instead of the full lease.
   */
  private async settle(tasks: ClaimedTask[], poll: () => Promise<void>) {
    try {
      await poll();
    } catch (error) {
      logger.error("Failed to poll in-app agent tasks", {
        error,
        projectId: tasks[0]?.projectId,
        taskIds: tasks.map((task) => task.id),
      });
      await Promise.all(
        tasks.map((task) => rescheduleAfterFailure(task)),
      ).catch((rescheduleError: unknown) => {
        logger.warn("Failed to reschedule in-app agent tasks", {
          error: rescheduleError,
        });
      });
    }
  }

  private async pollGroup(tasks: ClaimedTask[]) {
    const [first] = tasks;
    if (!first) return;
    const { projectId, triggeredByUserId } = first;

    // Keys are minted for the user who started the task, so their access is
    // checked again on every poll, as a run checks it on every start.
    const orgId = await userCanStillUseProject(first);
    if (!orgId) {
      await Promise.all(tasks.map((task) => abandonTask(task)));
      return;
    }

    const key = await prisma.$transaction((tx) =>
      createTemporaryMcpKey(tx, {
        orgId,
        projectId,
        userId: triggeredByUserId,
        name: taskApiKeyName,
        expiresAt: new Date(Date.now() + CLAIM_LEASE_MS),
      }),
    );
    try {
      const client = new MCPClient({
        id: `in-app-agent-task-poll-${randomUUID()}`,
        servers: {
          [LANGFUSE_MCP_TOOLSET_NAME]: {
            url: new URL(this.options.mcpUrl()),
            requestInit: {
              headers: {
                Authorization: `Basic ${Buffer.from(`${key.publicKey}:${key.secretKey}`).toString("base64")}`,
                "User-Agent": IN_APP_AGENT_MCP_USER_AGENT,
              },
            },
            tasks: true,
          },
        },
      });
      try {
        for (const task of tasks) {
          await this.settle([task], () => this.pollTask(client, task));
        }
      } finally {
        await client.disconnect().catch((error: unknown) => {
          logger.warn("Failed to close in-app agent task poll connection", {
            error,
            projectId,
          });
        });
      }
    } finally {
      await deleteApiKeys(prisma, {
        id: key.id,
        projectId,
        isInAppAgentKey: true,
      }).catch((error: unknown) => {
        logger.warn("Failed to delete in-app agent task poll key", {
          error,
          projectId,
        });
      });
    }
  }

  private async pollTask(client: MCPClient, task: ClaimedTask) {
    let outcome: TaskOutcome;
    try {
      outcome = toOutcome(
        await client.tasks.get(LANGFUSE_MCP_TOOLSET_NAME, task.id),
      );
    } catch (error) {
      if (!isUnknownTaskError(error)) {
        logger.warn("Failed to read in-app agent task", {
          error,
          projectId: task.projectId,
          taskId: task.id,
        });
        await rescheduleAfterFailure(task);
        return;
      }
      outcome = {
        status: "failed",
        statusMessage: "The task is no longer available.",
        result: null,
        body: "The Langfuse MCP server no longer knows this task, so its outcome is unknown. Check the feature it ran in before retrying.",
      };
    }

    if (
      outcome.status === "working" &&
      task.expiresAt.getTime() <= Date.now()
    ) {
      outcome = EXPIRED_OUTCOME;
    }

    if (outcome.status === "working") {
      await prisma.inAppAgentTask.updateMany({
        where: { projectId: task.projectId, id: task.id, status: "working" },
        data: {
          statusMessage: outcome.statusMessage,
          nextPollAt: new Date(Date.now() + task.pollIntervalMs),
        },
      });
      return;
    }

    await this.finishTask(task, outcome);
  }

  /** Records the outcome, then sends it to the conversation if it is idle. */
  private async finishTask(
    task: ClaimedTask,
    outcome: Exclude<TaskOutcome, { status: "working" }>,
  ) {
    const { count } = await prisma.inAppAgentTask.updateMany({
      where: { projectId: task.projectId, id: task.id, status: "working" },
      data: {
        status: outcome.status,
        statusMessage: outcome.statusMessage,
        result:
          outcome.result === null || outcome.result === undefined
            ? Prisma.JsonNull
            : (outcome.result as Prisma.InputJsonValue),
        notificationBody: outcome.body,
        finishedAt: new Date(),
      },
    });
    logger.info("In-app agent task ended", {
      projectId: task.projectId,
      taskId: task.id,
      status: outcome.status,
    });
    if (count === 0) return;
    await this.deliverOutcome({
      ...task,
      status: outcome.status,
      notificationBody: outcome.body,
    });
  }

  /**
   * Starts the run that reports an ended task. A busy conversation keeps the
   * outcome for a later tick, so it arrives once the current turn has ended
   * however that turn ends.
   */
  private async deliverOutcome(task: ClaimedTask) {
    const status = z
      .enum(IN_APP_AGENT_TASK_STATUSES)
      .exclude(["working"])
      .safeParse(task.status);
    if (!status.success) return;
    if (!(await userCanStillUseProject(task))) {
      await abandonTask(task);
      return;
    }
    const context = z.array(AgUiContextSchema).safeParse(task.context);
    const startedRunId = await prisma.$transaction(async (tx) => {
      const delivery = await deliverTaskNotificationInTransaction({
        tx,
        projectId: task.projectId,
        conversationId: task.conversationId,
        triggeredByUserId: task.triggeredByUserId,
        message: {
          id: `amsg_${randomUUID()}`,
          content: buildInAppAgentTaskNotification({
            taskId: task.id,
            toolName: task.toolName,
            status: status.data,
            body: task.notificationBody ?? "",
          }),
          context: context.success ? context.data : [],
        },
      });
      if (delivery.status === "busy") {
        await tx.inAppAgentTask.updateMany({
          where: { projectId: task.projectId, id: task.id, notifiedAt: null },
          data: { nextPollAt: new Date(Date.now() + MIN_POLL_INTERVAL_MS) },
        });
        return null;
      }
      await tx.inAppAgentTask.updateMany({
        where: { projectId: task.projectId, id: task.id, notifiedAt: null },
        data: { notifiedAt: new Date() },
      });
      return delivery.status === "started" ? delivery.runId : null;
    });

    if (startedRunId) {
      logger.info("In-app agent task outcome sent", {
        projectId: task.projectId,
        taskId: task.id,
        startedRunId,
      });
      await this.options.enqueueRun(task.projectId, startedRunId);
    }
  }
}

/**
 * After a failed read or delivery, waits longer than the poll interval before
 * the next attempt. Covers ended tasks whose outcome is not yet delivered.
 */
async function rescheduleAfterFailure(task: ClaimedTask) {
  await prisma.inAppAgentTask.updateMany({
    where: { projectId: task.projectId, id: task.id, notifiedAt: null },
    data: {
      nextPollAt: new Date(
        Date.now() + Math.min(task.pollIntervalMs * 6, MAX_RETRY_DELAY_MS),
      ),
    },
  });
}

/**
 * Stops polling a task whose project is gone or whose user may no longer read
 * it. Nothing is sent to the conversation, since its owner can no longer use it.
 */
async function abandonTask(task: ClaimedTask) {
  const now = new Date();
  await prisma.inAppAgentTask.updateMany({
    where: { projectId: task.projectId, id: task.id, status: "working" },
    data: {
      status: "cancelled",
      statusMessage: "The user who started the task can no longer access it.",
      finishedAt: now,
    },
  });
  await prisma.inAppAgentTask.updateMany({
    where: { projectId: task.projectId, id: task.id, notifiedAt: null },
    data: { notifiedAt: now },
  });
}

/**
 * The project's organization id while the task's user may still use Halo in
 * it: the project exists, AI features are on and they can read the project.
 */
async function userCanStillUseProject(
  task: Pick<ClaimedTask, "projectId" | "triggeredByUserId">,
): Promise<string | null> {
  const project = await prisma.project.findFirst({
    where: { id: task.projectId, deletedAt: null },
    select: {
      orgId: true,
      organization: { select: { aiFeaturesEnabled: true } },
    },
  });
  if (!project?.organization.aiFeaturesEnabled) return null;
  const access = await resolveUserProjectAccess({
    userId: task.triggeredByUserId,
    projectId: task.projectId,
    orgId: project.orgId,
    authorizedByAutomation: false,
  });
  return access ? project.orgId : null;
}

/** Takes due tasks for this worker; other workers skip them until the lease ends. */
async function claimDueTasks(): Promise<ClaimedTask[]> {
  return prisma.$queryRaw<ClaimedTask[]>`
    UPDATE in_app_agent_tasks AS t
    SET next_poll_at = NOW() + ${CLAIM_LEASE_MS} * INTERVAL '1 millisecond',
        updated_at = NOW()
    FROM (
      SELECT project_id, id
      FROM in_app_agent_tasks
      WHERE notified_at IS NULL AND next_poll_at <= NOW()
      ORDER BY next_poll_at
      LIMIT ${CLAIM_BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    ) AS due
    WHERE t.project_id = due.project_id AND t.id = due.id
    RETURNING
      t.project_id AS "projectId",
      t.id,
      t.conversation_id AS "conversationId",
      t.tool_name AS "toolName",
      t.triggered_by_user_id AS "triggeredByUserId",
      t.context,
      t.poll_interval_ms AS "pollIntervalMs",
      t.expires_at AS "expiresAt",
      t.status,
      t.notification_body AS "notificationBody"
  `;
}

type DetailedTask = Awaited<ReturnType<MCPClient["tasks"]["get"]>>;

function toOutcome(task: DetailedTask): TaskOutcome {
  const statusMessage = task.statusMessage ?? null;
  switch (task.status) {
    case "working":
    case "input_required":
      return { status: "working", statusMessage };
    case "completed":
      return {
        status: "completed",
        statusMessage,
        result: task.result,
        body: callToolResultText(task.result),
      };
    case "failed":
      return {
        status: "failed",
        statusMessage,
        result: task.error,
        body: `The task failed: ${task.error.message}`,
      };
    case "cancelled":
      return {
        status: "cancelled",
        statusMessage,
        result: null,
        body: `The task was cancelled${statusMessage ? `: ${statusMessage}` : "."}`,
      };
  }
}

/** The text a model reads from a `CallToolResult`. */
function callToolResultText(result: unknown): string {
  if (typeof result !== "object" || result === null) {
    return JSON.stringify(result);
  }
  const { content, structuredContent, isError } = result as {
    content?: unknown;
    structuredContent?: unknown;
    isError?: unknown;
  };
  const text = Array.isArray(content)
    ? content
        .flatMap((part: unknown) =>
          typeof part === "object" &&
          part !== null &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string"
            ? [(part as { text: string }).text]
            : [],
        )
        .join("\n")
    : "";
  const body =
    text ||
    (structuredContent !== undefined ? JSON.stringify(structuredContent) : "");
  return isError === true ? `The task ended with an error: ${body}` : body;
}

function isUnknownTaskError(error: unknown): boolean {
  for (
    let current: unknown = error;
    typeof current === "object" && current !== null;
    current = (current as { cause?: unknown }).cause
  ) {
    if ((current as { code?: unknown }).code === UNKNOWN_TASK_ERROR_CODE) {
      return true;
    }
  }
  return false;
}
